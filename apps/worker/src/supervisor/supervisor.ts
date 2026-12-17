import type { Supervisor, SupervisorExit, SupervisorStartInput } from '@koinos/core';
import { buildRunEnv } from './env.js';
import { observe } from './observe.js';
import { buildOpencodeConfig, type RouteLimits } from './opencode-config.js';
import { createRunDir, type RunDir } from './run-dir.js';
import { Slots } from './slots.js';
import { mcpConnected, randomServerPassword, readListenUrl, type McpProbe } from './serve.js';
import { processSpawner, type Spawner, type SpawnedProcess } from './spawner.js';
import { stopProcess, type StopTimings } from './stop.js';

export const START_TIMEOUT_MS = 60_000;

export interface RunStatus {
  /** The run row's state. */
  state: string;
  tokenRevoked: boolean;
}

export interface SupervisorOptions {
  /** Executable of OpenCode (`OPENCODE_BIN`) and any fixed leading arguments. */
  command: readonly string[];
  mcpUrl: string;
  gatewayUrl: string;
  /** Directory that holds one directory per run. */
  runsRoot: string;
  slots: Slots;
  limits: (route: string) => RouteLimits;
  /** Reads the run row; polled to detect bridge contact and a revoked token. */
  status: (runId: string) => Promise<RunStatus | null>;
  wallClockMs: number;
  startTimeoutMs?: number;
  pollMs?: number;
  stopTimings?: StopTimings;
  spawner?: Spawner;
  /** Asks the run's server whether its `koinos` MCP server is connected; tests inject their own. */
  mcpConnected?: (probe: McpProbe) => Promise<boolean>;
  /** Pause between two connection checks (default 200 ms). */
  connectPollMs?: number;
  /** Switch uid and gid per slot; only valid as root on Linux (orchestrator ruling 12). */
  isolate?: boolean;
  /** Called when a stop got no observed exit within its limit: the attempt is then `unresolved`. */
  onStopUnconfirmed?: (runId: string) => void;
  /** Message-free log sink: exit code and byte counts only. */
  log?: (line: string, fields: Record<string, unknown>) => void;
}

/** True when the process may switch uid: root on Linux. */
export function canIsolate(): boolean {
  return process.platform === 'linux' && process.getuid?.() === 0;
}

type Exit = { code: number | null; signal: string | null };

/** One OpenCode process of a run, with its memoised stop and its observed exit. */
interface Handle {
  proc: SpawnedProcess;
  exited: Exit | null;
  stopping?: Promise<Exit | null>;
}

/** The two processes of a run: the server that connects the tools and makes the calls, and the client. */
interface LiveRun {
  server: Handle;
  client?: Handle;
  reason?: SupervisorExit['reason'];
  /** The tools are connected and the client was spawned: the start timeout no longer applies. */
  started?: boolean;
  /** `onStopUnconfirmed` was called for this run. */
  unconfirmed?: boolean;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The worker supervisor (08 §3 steps 2 to 5): per run, one disposable `opencode serve` process and,
 * once its `koinos` MCP server is connected (#126), one `opencode run --server` client, in their own
 * directory, slot uid and allowlisted environment. A 60 s start timeout without bridge contact, the
 * wall clock and a revoked token all go through the stop path, which ends both processes. The run
 * directory is deleted, and the slot freed, only after both are gone.
 */
export class RunSupervisor implements Supervisor {
  private readonly live = new Map<string, LiveRun>();
  private warnedIsolation = false;

  constructor(private readonly options: SupervisorOptions) {}

  get liveRuns(): number {
    return this.live.size;
  }

  async run(input: SupervisorStartInput): Promise<SupervisorExit> {
    const o = this.options;
    const slot = o.slots.acquire();
    if (!slot) throw new Error('No free run slot');
    let dir: RunDir | undefined;
    let entry: LiveRun | undefined;
    try {
      const isolate = o.isolate ?? canIsolate();
      if (!isolate && !this.warnedIsolation) {
        this.warnedIsolation = true;
        o.log?.('run isolation off', {});
      }
      const runDir = await createRunDir({
        root: o.runsRoot,
        runId: input.runId,
        config: buildOpencodeConfig(input.modelRoute, o.limits(input.modelRoute)),
        context: input.context,
        ...(isolate ? { owner: { uid: slot.uid, gid: slot.gid } } : {}),
      });
      dir = runDir;
      const spawn = o.spawner ?? processSpawner;
      const password = randomServerPassword();
      const spawnAs = (args: string[], role: 'server' | 'client'): Handle => {
        const proc = spawn({
          command: o.command,
          args,
          cwd: runDir.dir,
          env: buildRunEnv({
            token: input.token,
            mcpUrl: o.mcpUrl,
            gatewayUrl: o.gatewayUrl,
            runDir: runDir.dir,
            configPath: runDir.configPath,
            password: { role, value: password },
            ...(process.env.PATH ? { path: process.env.PATH } : {}),
          }),
          ...(isolate ? { uid: slot.uid, gid: slot.gid } : {}),
        });
        const handle: Handle = { proc, exited: null };
        void proc.exit.then((exit) => (handle.exited = exit));
        return handle;
      };
      // Port 0: the server picks a free port itself and prints it, so concurrent runs never race for one.
      const server = spawnAs(['serve', '--hostname', '127.0.0.1', '--port', '0'], 'server');
      const run: LiveRun = { server };
      entry = run;
      this.live.set(input.runId, run);
      const watch = this.watch(input.runId, run);
      let exit: Exit;
      let serverDied = false;
      let observed: ReturnType<typeof observe> | undefined;
      try {
        const url = await this.connect(run, runDir.dir, password);
        if (url && !run.reason) {
          // A server that dies under a live client takes the run down: the client is stopped, not trusted.
          void server.proc.exit.then(() => {
            if (!run.client?.exited && !run.reason) {
              serverDied = true;
              if (run.client) void this.stopHandle(run.client);
            }
          });
          const client = spawnAs(
            [
              'run',
              '--server',
              url,
              '--format',
              'json',
              '--model',
              `koinos/${input.modelRoute}`,
              input.triggerPrompt,
            ],
            'client',
          );
          run.client = client;
          run.started = true;
          observed = observe(client.proc.stdout);
          exit = await client.proc.exit;
        } else {
          // The server never connected (it died, or the start path stopped it): no model call was made.
          const ended = await server.proc.exit;
          exit = !run.reason && ended.code === 0 ? { code: 1, signal: null } : ended;
        }
      } finally {
        watch.cancel();
      }
      // A process whose token was revoked (a person's stop, the kill switch) can die on its own 401 before
      // the next poll sees the revocation: the exit is still the revoked run's, not a failure.
      if (!run.reason && (await o.status(input.runId).catch(() => null))?.tokenRevoked) {
        run.reason = 'revoked';
      }
      const seen = observed ? await observed : undefined;
      o.log?.('run process exited', {
        runId: input.runId,
        code: exit.code,
        signal: exit.signal,
        bytes: seen?.bytes ?? 0,
        events: seen?.events ?? 0,
      });
      // The client can only have exited 0 on its own if its server was still there.
      if (!run.reason && server.exited) serverDied = true;
      if (serverDied && exit.code === 0 && exit.signal === null) exit = { code: 1, signal: null };
      const clean = exit.code === 0 && exit.signal === null && !run.reason;
      return {
        ...exit,
        ...(run.reason ? { reason: run.reason } : {}),
        ...(!clean && seen?.tail ? { tail: seen.tail } : {}),
      };
    } finally {
      // Q-03, INV-19: the run is not over, and stays live for stop() and the watchdog, until BOTH
      // processes have exited; only then are its directory removed and its slot (uid) freed.
      try {
        const handles = entry ? [entry.server, ...(entry.client ? [entry.client] : [])] : [];
        const gone = (await Promise.all(handles.map((h) => this.stopHandle(h)))).every((e) => e);
        if (!gone) {
          this.reportUnconfirmed(input.runId, entry);
          await Promise.all(handles.map((h) => h.proc.exit));
        }
      } finally {
        this.live.delete(input.runId);
        try {
          await dir?.remove();
        } catch {
          o.log?.('run directory removal failed', { runId: input.runId });
        } finally {
          o.slots.release(slot);
        }
      }
    }
  }

  /** Stops a live run; resolves when both its processes are gone, or null when one was not observed. */
  async stop(
    runId: string,
    reason: SupervisorExit['reason'] = 'stopped',
  ): Promise<SupervisorExit | null> {
    const entry = this.live.get(runId);
    if (!entry) return null;
    entry.reason ??= reason;
    const exit = await this.stopRun(entry);
    return exit && { ...exit, ...(entry.reason ? { reason: entry.reason } : {}) };
  }

  /** Signals both processes; the client's exit when there is one, null when any exit was not observed. */
  private async stopRun(entry: LiveRun): Promise<Exit | null> {
    const handles = [entry.server, ...(entry.client ? [entry.client] : [])];
    const exits = await Promise.all(handles.map((h) => this.stopHandle(h)));
    if (exits.some((e) => !e)) return null;
    return exits[exits.length - 1] ?? null;
  }

  private reportUnconfirmed(runId: string, entry: LiveRun | undefined): void {
    if (!entry || entry.unconfirmed) return;
    entry.unconfirmed = true;
    this.options.onStopUnconfirmed?.(runId);
  }

  private stopHandle(handle: Handle): Promise<Exit | null> {
    if (handle.exited) return Promise.resolve(handle.exited);
    handle.stopping ??= stopProcess(handle.proc, this.options.stopTimings);
    return handle.stopping;
  }

  /**
   * Waits until the server's `koinos` MCP server is connected (08 §3 step 4). Returns the server's
   * base URL, or null when the server died, printed no address, or the run is being stopped.
   */
  private async connect(run: LiveRun, dir: string, password: string): Promise<string | null> {
    const o = this.options;
    const url = await Promise.race([
      readListenUrl(run.server.proc.stdout),
      run.server.proc.exit.then(() => null),
    ]);
    if (!url) return null;
    const check = o.mcpConnected ?? mcpConnected;
    while (!run.reason && !run.server.exited) {
      if (await check({ url, password, dir })) return url;
      await Promise.race([sleep(o.connectPollMs ?? 200), run.server.proc.exit]);
    }
    return null;
  }

  private watch(runId: string, entry: LiveRun) {
    const o = this.options;
    const started = Date.now();
    let last = started;
    /** Time the run was not `paused_provider`; a pause does not count against the wall clock (08 §5). */
    let active = 0;
    let contacted = false;
    let cancelled = false;
    let stopping = false;
    const stop = (reason: SupervisorExit['reason']): void => {
      if (stopping) return;
      stopping = true;
      entry.reason ??= reason;
      void this.stopRun(entry).then((exited) => {
        if (!exited) this.reportUnconfirmed(runId, entry);
      });
    };
    const tick = async (): Promise<void> => {
      if (cancelled || stopping) return;
      const status = await o.status(runId).catch(() => null);
      if (cancelled) return;
      const at = Date.now();
      if (status?.state !== 'paused_provider') active += at - last;
      last = at;
      const elapsed = at - started;
      if (status && status.state !== 'starting') contacted = true;
      if (status?.tokenRevoked) return stop('revoked');
      if (active >= o.wallClockMs) return stop('wall_clock');
      if ((!entry.started || !contacted) && elapsed >= (o.startTimeoutMs ?? START_TIMEOUT_MS))
        return stop('start_timeout');
    };
    const timer = setInterval(() => void tick(), o.pollMs ?? 2_000);
    return {
      cancel: () => {
        cancelled = true;
        clearInterval(timer);
      },
    };
  }
}
