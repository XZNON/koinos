import type { Supervisor, SupervisorExit, SupervisorStartInput } from '@koinos/core';
import { buildRunEnv } from './env.js';
import { observe } from './observe.js';
import { buildOpencodeConfig, type RouteLimits } from './opencode-config.js';
import { createRunDir, type RunDir } from './run-dir.js';
import { Slots } from './slots.js';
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

/**
 * The worker supervisor (08 §3 steps 2 to 5): one disposable OpenCode process per run, in its own
 * directory, slot uid and allowlisted environment. A 60 s start timeout without bridge contact, the
 * wall clock and a revoked token all go through the stop path. The run directory is deleted at the end.
 */
export class RunSupervisor implements Supervisor {
  private readonly live = new Map<
    string,
    { proc: SpawnedProcess; reason?: SupervisorExit['reason'] }
  >();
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
    try {
      const isolate = o.isolate ?? canIsolate();
      if (!isolate && !this.warnedIsolation) {
        this.warnedIsolation = true;
        o.log?.('run isolation off', {});
      }
      dir = await createRunDir({
        root: o.runsRoot,
        runId: input.runId,
        config: buildOpencodeConfig(input.modelRoute, o.limits(input.modelRoute)),
        context: input.context,
        ...(isolate ? { owner: { uid: slot.uid, gid: slot.gid } } : {}),
      });
      const proc = (o.spawner ?? processSpawner)({
        command: o.command,
        args: [
          'run',
          '--format',
          'json',
          '--model',
          `koinos/${input.modelRoute}`,
          input.triggerPrompt,
        ],
        cwd: dir.dir,
        env: buildRunEnv({
          token: input.token,
          mcpUrl: o.mcpUrl,
          gatewayUrl: o.gatewayUrl,
          runDir: dir.dir,
          configPath: dir.configPath,
          ...(process.env.PATH ? { path: process.env.PATH } : {}),
        }),
        ...(isolate ? { uid: slot.uid, gid: slot.gid } : {}),
      });
      const entry: { proc: SpawnedProcess; reason?: SupervisorExit['reason'] } = { proc };
      this.live.set(input.runId, entry);
      const observed = observe(proc.stdout);
      const watch = this.watch(input.runId, entry);
      const exit = await proc.exit;
      watch.cancel();
      // A process whose token was revoked (a person's stop, the kill switch) can die on its own 401 before
      // the next poll sees the revocation: the exit is still the revoked run's, not a failure.
      if (!entry.reason && (await o.status(input.runId).catch(() => null))?.tokenRevoked) {
        entry.reason = 'revoked';
      }
      const seen = await observed;
      o.log?.('run process exited', {
        runId: input.runId,
        code: exit.code,
        signal: exit.signal,
        bytes: seen.bytes,
        events: seen.events,
      });
      const clean = exit.code === 0 && exit.signal === null && !entry.reason;
      return {
        ...exit,
        ...(entry.reason ? { reason: entry.reason } : {}),
        ...(!clean && seen.tail ? { tail: seen.tail } : {}),
      };
    } finally {
      this.live.delete(input.runId);
      o.slots.release(slot);
      await dir?.remove();
    }
  }

  /** Stops a live run; resolves when its process is gone, or null when none was observed. */
  async stop(
    runId: string,
    reason: SupervisorExit['reason'] = 'stopped',
  ): Promise<SupervisorExit | null> {
    const entry = this.live.get(runId);
    if (!entry) return null;
    entry.reason ??= reason;
    const exit = await stopProcess(entry.proc, this.options.stopTimings);
    return exit && { ...exit, ...(entry.reason ? { reason: entry.reason } : {}) };
  }

  private watch(runId: string, entry: { proc: SpawnedProcess; reason?: SupervisorExit['reason'] }) {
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
      void stopProcess(entry.proc, o.stopTimings).then((exited) => {
        if (!exited) o.onStopUnconfirmed?.(runId);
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
      if (!contacted && elapsed >= (o.startTimeoutMs ?? START_TIMEOUT_MS))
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
