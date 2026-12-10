import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Slots } from './slots.js';
import type { Spawner } from './spawner.js';
import { RunSupervisor } from './supervisor.js';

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

/** A process that exits when it is signalled. */
const spawner: Spawner = () => {
  let done!: (v: { code: number | null; signal: string | null }) => void;
  const exit = new Promise<{ code: number | null; signal: string | null }>((r) => (done = r));
  return {
    pid: 1,
    stdout: Readable.from([]),
    exit,
    signal: () => done({ code: null, signal: 'SIGTERM' }),
  };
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
      spawner,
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
