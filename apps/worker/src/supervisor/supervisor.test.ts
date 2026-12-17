import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Slots } from './slots.js';
import type { SpawnInput, Spawner } from './spawner.js';
import { RunSupervisor, type SupervisorOptions } from './supervisor.js';

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'koinos-sup-'));
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(root, { recursive: true, force: true });
});

type Exit = { code: number | null; signal: string | null };

interface FakeProc {
  kind: 'serve' | 'run';
  input: SpawnInput;
  signals: string[];
  exited: boolean;
  finish: (exit?: Exit) => void;
}

/**
 * A fake OpenCode: `serve` prints its listening line, `run --server` is the client. A process exits when
 * signalled unless `stubborn` names its kind, which then ignores every signal until `finish()`.
 */
function fakeOpencode(options: { stubborn?: 'serve' | 'run'; failRun?: boolean } = {}) {
  const procs: FakeProc[] = [];
  const spawner: Spawner = (input) => {
    const kind = input.args[0] === 'serve' ? 'serve' : 'run';
    if (kind === 'run' && options.failRun) throw new Error('spawn failed');
    let done!: (v: Exit) => void;
    const exit = new Promise<Exit>((r) => (done = r));
    const stdout = new PassThrough();
    const proc: FakeProc = {
      kind,
      input,
      signals: [],
      exited: false,
      finish: (e = { code: 0, signal: null }) => {
        proc.exited = true;
        stdout.end();
        done(e);
      },
    };
    procs.push(proc);
    if (kind === 'serve') stdout.write('server listening on http://127.0.0.1:4096\n');
    return {
      pid: procs.length,
      stdout,
      exit,
      signal: (signal) => {
        proc.signals.push(signal);
        if (options.stubborn !== kind) proc.finish({ code: null, signal });
      },
    };
  };
  const of = (kind: 'serve' | 'run') => procs.find((p) => p.kind === kind);
  return { spawner, procs, serve: () => of('serve'), run: () => of('run') };
}

const input = (runId = 'r1') => ({
  runId,
  token: 't',
  context: 'c',
  modelRoute: 'turns.default',
  triggerPrompt: 'p',
});

function setup(overrides: Partial<SupervisorOptions> = {}) {
  return new RunSupervisor({
    command: ['x'],
    mcpUrl: 'http://x',
    gatewayUrl: 'http://x',
    runsRoot: root,
    slots: new Slots(1),
    limits: () => ({ contextWindow: 1000, maxOutputTokens: 100 }),
    status: () => Promise.resolve({ state: 'running', tokenRevoked: false }),
    wallClockMs: 600_000,
    pollMs: 10_000,
    isolate: false,
    mcpConnected: () => Promise.resolve(true),
    ...overrides,
  });
}

/** Lets real file system work finish: the fake timers do not cover it. */
const until = async (done: () => boolean): Promise<void> => {
  for (let i = 0; i < 100_000 && !done(); i++) await new Promise((r) => setImmediate(r));
};

const tick = async (n = 20): Promise<void> => {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
};

describe('RunSupervisor wall clock', () => {
  it('wall clock excludes paused_provider: a run paused for 300 s of a 600 s budget is not stopped at 600 s', async () => {
    let state = 'running';
    const supervisor = new RunSupervisor({
      command: ['x'],
      mcpUrl: 'http://x',
      gatewayUrl: 'http://x',
      runsRoot: root,
      slots: new Slots(1),
      limits: () => ({ contextWindow: 1000, maxOutputTokens: 100 }),
      status: () => Promise.resolve({ state, tokenRevoked: false }),
      wallClockMs: 600_000,
      pollMs: 10_000,
      isolate: false,
      spawner: fakeOpencode().spawner,
      mcpConnected: () => Promise.resolve(true),
    });
    let reason: string | undefined;
    const run = supervisor
      .run({
        runId: 'r1',
        token: 't',
        context: 'c',
        modelRoute: 'turns.default',
        triggerPrompt: 'p',
      })
      .then((exit) => (reason = exit.reason ?? 'ended'));
    while (supervisor.liveRuns === 0) await new Promise((r) => setImmediate(r));
    await vi.advanceTimersByTimeAsync(150_000);
    state = 'paused_provider';
    await vi.advanceTimersByTimeAsync(300_000);
    state = 'running';
    // 650 s of wall time but only 350 s of run time.
    await vi.advanceTimersByTimeAsync(200_000);
    expect(reason).toBeUndefined();
    await vi.advanceTimersByTimeAsync(330_000);
    await run;
    expect(reason).toBe('wall_clock');
  });
});

describe('RunSupervisor revoked token', () => {
  it('a process that dies on its own after its token was revoked (a 401 before the next poll) exits with reason revoked, not as a failure', async () => {
    const fake = fakeOpencode();
    const supervisor = setup({
      // A person stopped the run: the token is revoked, but no poll has run yet.
      status: () => Promise.resolve({ state: 'running', tokenRevoked: true }),
      spawner: fake.spawner,
    });
    const run = supervisor.run({
      runId: 'r2',
      token: 't',
      context: 'c',
      modelRoute: 'turns.default',
      triggerPrompt: 'p',
    });
    while (!fake.run()) await new Promise((r) => setImmediate(r));
    fake.run()?.finish({ code: 1, signal: null });
    expect((await run).reason).toBe('revoked');
  });
});

describe('RunSupervisor connects the tools before the first prompt (#126, 08 section 3)', () => {
  it('no run process is spawned before the koinos MCP server is connected; the run then points at the server', async () => {
    const fake = fakeOpencode();
    let connected = false;
    const probes: string[] = [];
    const supervisor = setup({
      spawner: fake.spawner,
      mcpConnected: (probe) => {
        probes.push(probe.url);
        return Promise.resolve(connected);
      },
    });
    const run = supervisor.run(input());
    await until(() => !!fake.serve());
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fake.serve()).toBeDefined();
    expect(probes.length).toBeGreaterThan(1);
    expect(fake.run()).toBeUndefined();
    connected = true;
    await vi.advanceTimersByTimeAsync(1_000);
    const client = fake.run();
    expect(client).toBeDefined();
    expect(client?.input.args).toEqual(
      expect.arrayContaining(['run', '--server', 'http://127.0.0.1:4096', '--format', 'json']),
    );
    expect(fake.serve()?.input.args).toEqual(['serve', '--hostname', '127.0.0.1', '--port', '0']);
    client?.finish();
    expect((await run).code).toBe(0);
  });

  it('INV-27 the password is random per run, in the environment of each process only, and never in an argument', async () => {
    const passwords: string[] = [];
    for (const runId of ['r1', 'r2']) {
      const fake = fakeOpencode();
      const run = setup({ spawner: fake.spawner }).run(input(runId));
      while (!fake.run()) await tick(1);
      const server = fake.serve()!.input;
      const client = fake.run()!.input;
      const password = server.env.OPENCODE_SERVER_PASSWORD;
      expect(password).toBeTruthy();
      expect(client.env.OPENCODE_PASSWORD).toBe(password);
      expect(server.env.OPENCODE_PASSWORD).toBeUndefined();
      expect(client.env.OPENCODE_SERVER_PASSWORD).toBeUndefined();
      for (const args of [server.args, client.args]) {
        expect(args.join(' ')).not.toContain(password);
      }
      passwords.push(password ?? '');
      fake.run()?.finish();
      await run;
    }
    expect(passwords[0]).not.toBe(passwords[1]);
  });

  it('the password is never logged and never written to the run directory', async () => {
    const fake = fakeOpencode();
    const lines: string[] = [];
    const written: string[] = [];
    const supervisor = setup({
      spawner: fake.spawner,
      log: (line, fields) => lines.push(JSON.stringify({ line, fields })),
    });
    const run = supervisor.run(input());
    while (!fake.run()) await tick(1);
    const password = fake.serve()?.input.env.OPENCODE_SERVER_PASSWORD ?? '';
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else written.push(readFileSync(path, 'utf8'));
      }
    };
    walk(root);
    fake.run()?.finish({ code: 1, signal: null });
    await run;
    expect(password.length).toBeGreaterThan(20);
    expect(written.length).toBeGreaterThan(0);
    expect(written.join('\n')).not.toContain(password);
    expect(lines.join('\n')).not.toContain(password);
  });

  it('a server that never connects ends the run with start_timeout, makes no model call and stops the server', async () => {
    const fake = fakeOpencode();
    const supervisor = setup({
      spawner: fake.spawner,
      mcpConnected: () => Promise.resolve(false),
      status: () => Promise.resolve({ state: 'starting', tokenRevoked: false }),
      startTimeoutMs: 60_000,
      pollMs: 2_000,
    });
    const run = supervisor.run(input());
    await until(() => !!fake.serve());
    await vi.advanceTimersByTimeAsync(70_000);
    const exit = await run;
    expect(exit.reason).toBe('start_timeout');
    expect(fake.run()).toBeUndefined();
    expect(fake.serve()?.exited).toBe(true);
    expect(supervisor.liveRuns).toBe(0);
  });

  it('a server that dies before connecting makes no model call and ends non-clean without waiting for the timeout', async () => {
    const fake = fakeOpencode();
    const supervisor = setup({ spawner: fake.spawner, mcpConnected: () => Promise.resolve(false) });
    const run = supervisor.run(input());
    while (!fake.serve()) await tick(1);
    fake.serve()?.finish({ code: 0, signal: null });
    const exit = await run;
    expect(exit.code).not.toBe(0);
    expect(fake.run()).toBeUndefined();
  });

  it('a server that prints no listening line makes no model call and ends non-clean', async () => {
    const fake = fakeOpencode();
    const supervisor = setup({ spawner: fake.spawner, mcpConnected: () => Promise.resolve(false) });
    const run = supervisor.run(input());
    while (!fake.serve()) await tick(1);
    fake.serve()?.finish({ code: 1, signal: null });
    expect((await run).code).toBe(1);
    expect(fake.run()).toBeUndefined();
  });
});

describe('RunSupervisor stops both processes on every end path (#126, Q-03)', () => {
  const bothGone = (fake: ReturnType<typeof fakeOpencode>): boolean =>
    fake.procs.length === 2 && fake.procs.every((p) => p.exited);

  it('a clean exit of the client stops the server', async () => {
    const fake = fakeOpencode();
    const run = setup({ spawner: fake.spawner }).run(input());
    while (!fake.run()) await tick(1);
    fake.run()?.finish();
    const exit = await run;
    expect(exit.code).toBe(0);
    expect(exit.reason).toBeUndefined();
    expect(bothGone(fake)).toBe(true);
    expect(fake.serve()?.signals).toContain('SIGTERM');
  });

  it('a nonzero exit of the client stops the server and stays nonzero', async () => {
    const fake = fakeOpencode();
    const run = setup({ spawner: fake.spawner }).run(input());
    while (!fake.run()) await tick(1);
    fake.run()?.finish({ code: 3, signal: null });
    expect((await run).code).toBe(3);
    expect(bothGone(fake)).toBe(true);
  });

  it('stop() signals both and resolves only when both exited', async () => {
    const fake = fakeOpencode({ stubborn: 'serve' });
    const supervisor = setup({ spawner: fake.spawner, stopTimings: { termGraceMs: 1_000 } });
    const run = supervisor.run(input());
    while (!fake.run()) await tick(1);
    let confirmed: unknown = 'pending';
    void supervisor.stop('r1').then((exit) => (confirmed = exit));
    await vi.advanceTimersByTimeAsync(500);
    expect(fake.run()?.exited).toBe(true);
    expect(fake.serve()?.exited).toBe(false);
    expect(confirmed).toBe('pending');
    fake.serve()?.finish({ code: null, signal: 'SIGKILL' });
    await vi.advanceTimersByTimeAsync(10);
    expect(confirmed).toMatchObject({ reason: 'stopped' });
    expect((await run).reason).toBe('stopped');
    expect(bothGone(fake)).toBe(true);
  });

  it('a stop is not confirmed while the server is alive, and the run directory stays until it is gone', async () => {
    const fake = fakeOpencode({ stubborn: 'serve' });
    const supervisor = setup({
      spawner: fake.spawner,
      stopTimings: { termGraceMs: 1_000, exitWaitMs: 2_000 },
    });
    const run = supervisor.run(input());
    while (!fake.run()) await tick(1);
    const dir = fake.run()?.input.cwd ?? '';
    let confirmed: unknown = 'pending';
    void supervisor.stop('r1').then((exit) => (confirmed = exit));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(confirmed).toBeNull();
    expect(fake.serve()?.signals).toEqual(['SIGTERM', 'SIGKILL']);
    expect(existsSync(dir)).toBe(true);
    // Q-03: run() does not resolve, and the run stays live, while the server is alive.
    let settled = false;
    void run.then(() => (settled = true));
    await tick();
    expect(settled).toBe(false);
    expect(supervisor.liveRuns).toBe(1);
    fake.serve()?.finish({ code: null, signal: 'SIGKILL' });
    expect((await run).reason).toBe('stopped');
    await until(() => !existsSync(dir));
    expect(existsSync(dir)).toBe(false);
    expect(supervisor.liveRuns).toBe(0);
  });

  it('a stop request while the server is still connecting stops the server and spawns no client', async () => {
    const fake = fakeOpencode();
    const supervisor = setup({ spawner: fake.spawner, mcpConnected: () => Promise.resolve(false) });
    const run = supervisor.run(input());
    while (!fake.serve()) await tick(1);
    await vi.advanceTimersByTimeAsync(1_000);
    await supervisor.stop('r1');
    const exit = await run;
    expect(exit.reason).toBe('stopped');
    expect(fake.run()).toBeUndefined();
    expect(fake.serve()?.exited).toBe(true);
  });

  it('the wall clock and a revoked token stop both processes', async () => {
    for (const [reason, status] of [
      ['wall_clock', { state: 'running', tokenRevoked: false }],
      ['revoked', { state: 'running', tokenRevoked: true }],
    ] as const) {
      const fake = fakeOpencode();
      const run = setup({
        spawner: fake.spawner,
        wallClockMs: 30_000,
        status: () => Promise.resolve(status),
      }).run(input());
      await until(() => fake.procs.length > 1);
      await vi.advanceTimersByTimeAsync(40_000);
      expect((await run).reason).toBe(reason);
      expect(bothGone(fake)).toBe(true);
    }
  });

  it('a spawn error of the client stops the server and removes the run directory', async () => {
    const fake = fakeOpencode({ failRun: true });
    const supervisor = setup({ spawner: fake.spawner });
    await expect(supervisor.run(input())).rejects.toThrow('spawn failed');
    expect(fake.serve()?.exited).toBe(true);
    expect(supervisor.liveRuns).toBe(0);
    expect(readdirSync(root)).toEqual([]);
  });

  it('a server that dies while the run is going stops the client and the run is not clean', async () => {
    const fake = fakeOpencode();
    const run = setup({ spawner: fake.spawner }).run(input());
    while (!fake.run()) await tick(1);
    fake.serve()?.finish({ code: 1, signal: null });
    const exit = await run;
    expect(fake.run()?.signals).toContain('SIGTERM');
    expect(exit.code === 0 && exit.signal === null).toBe(false);
    expect(bothGone(fake)).toBe(true);
  });

  it('an unconfirmed server stop after a clean client exit is reported and keeps the slot and directory', async () => {
    const fake = fakeOpencode({ stubborn: 'serve' });
    const unconfirmed: string[] = [];
    const slots = new Slots(1);
    const supervisor = setup({
      spawner: fake.spawner,
      slots,
      stopTimings: { termGraceMs: 100, exitWaitMs: 100 },
      onStopUnconfirmed: (id) => unconfirmed.push(id),
    });
    const run = supervisor.run(input());
    while (!fake.run()) await tick(1);
    const dir = fake.run()?.input.cwd ?? '';
    fake.run()?.finish();
    await vi.advanceTimersByTimeAsync(1_000);
    // INV-19 and Q-03: run() has not resolved, so nobody confirms the stop or restarts under a live server.
    let settled = false;
    void run.then(() => (settled = true));
    await tick();
    expect(settled).toBe(false);
    expect(supervisor.liveRuns).toBe(1);
    expect(unconfirmed).toEqual(['r1']);
    expect(existsSync(dir)).toBe(true);
    expect(slots.acquire()).toBeNull();
    // The watchdog's stop() still reaches the run, and the server's late exit confirms it.
    fake.serve()?.finish({ code: null, signal: 'SIGKILL' });
    await vi.advanceTimersByTimeAsync(10);
    expect((await run).code).toBe(0);
    expect(await supervisor.stop('r1')).toBeNull();
    await until(() => !existsSync(dir));
    expect(existsSync(dir)).toBe(false);
    await until(() => slots.free > 0);
    expect(slots.acquire()).not.toBeNull();
  });
});

describe('review fixes on #127', () => {
  it('stop() on a run whose server is still shutting down after a clean client exit confirms the exit and does not report it unconfirmed', async () => {
    const fake = fakeOpencode({ stubborn: 'serve' });
    const unconfirmed: string[] = [];
    const supervisor = setup({
      spawner: fake.spawner,
      stopTimings: { termGraceMs: 5_000, exitWaitMs: 5_000 },
      onStopUnconfirmed: (id) => unconfirmed.push(id),
    });
    const run = supervisor.run(input());
    while (!fake.run()) await tick(1);
    fake.run()?.finish();
    await tick();
    // The wall-clock watchdog fires now, while the server is still going down.
    let stopped: unknown = 'pending';
    void supervisor.stop('r1', 'wall_clock').then((e) => (stopped = e));
    await vi.advanceTimersByTimeAsync(100);
    fake.serve()?.finish({ code: null, signal: 'SIGTERM' });
    await vi.advanceTimersByTimeAsync(10);
    expect((await run).code).toBe(0);
    expect(stopped).not.toBeNull();
    expect(stopped).not.toBe('pending');
    expect(unconfirmed).toEqual([]);
  });

  it('the start timeout applies until the tools are connected, whatever the run state: the server contacting the bridge does not end it', async () => {
    const fake = fakeOpencode();
    const supervisor = setup({
      spawner: fake.spawner,
      mcpConnected: () => Promise.resolve(false),
      // The server's own MCP initialize already moved the run out of `starting`.
      status: () => Promise.resolve({ state: 'running', tokenRevoked: false }),
      startTimeoutMs: 60_000,
      pollMs: 2_000,
    });
    const run = supervisor.run(input());
    await until(() => !!fake.serve());
    await vi.advanceTimersByTimeAsync(70_000);
    expect((await run).reason).toBe('start_timeout');
    expect(fake.run()).toBeUndefined();
    expect(fake.serve()?.exited).toBe(true);
  });

  it('a client that exits 0 when the server is already gone is not a clean run', async () => {
    const fake = fakeOpencode();
    const run = setup({ spawner: fake.spawner }).run(input());
    while (!fake.run()) await tick(1);
    fake.serve()?.finish({ code: 0, signal: null });
    fake.run()?.finish({ code: 0, signal: null });
    const exit = await run;
    expect(exit.code === 0 && exit.signal === null).toBe(false);
  });
});
