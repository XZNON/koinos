import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { Slots } from './slots.js';
import type { Spawner } from './spawner.js';
import { RunSupervisor } from './supervisor.js';

vi.mock('./run-dir.js', () => ({
  createRunDir: () =>
    Promise.resolve({
      dir: '/nowhere/r1',
      configPath: '/nowhere/r1/opencode.json',
      remove: () => Promise.reject(new Error('EBUSY')),
    }),
}));

describe('RunSupervisor cleanup', () => {
  it('a run directory that cannot be removed still frees the slot and rejects nothing', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown): number => unhandled.push(e);
    process.on('unhandledRejection', onUnhandled);
    const spawner: Spawner = (input) => {
      const stdout = new PassThrough();
      if (input.args[0] === 'serve') stdout.write('server listening on http://127.0.0.1:4096\n');
      let done!: (e: { code: number | null; signal: string | null }) => void;
      const exit = new Promise<{ code: number | null; signal: string | null }>((resolve) => {
        done = resolve;
        if (input.args[0] === 'run') setTimeout(() => resolve({ code: 0, signal: null }), 10);
      });
      void exit.then(() => stdout.end());
      return { pid: 1, stdout, exit, signal: () => done({ code: null, signal: 'SIGTERM' }) };
    };
    const slots = new Slots(1);
    const logs: string[] = [];
    const supervisor = new RunSupervisor({
      command: ['x'],
      mcpUrl: 'http://x',
      gatewayUrl: 'http://x',
      runsRoot: '/nowhere',
      slots,
      limits: () => ({ contextWindow: 1000, maxOutputTokens: 100 }),
      status: () => Promise.resolve({ state: 'running', tokenRevoked: false }),
      wallClockMs: 60_000,
      isolate: false,
      spawner,
      mcpConnected: () => Promise.resolve(true),
      log: (line) => logs.push(line),
    });
    const exit = await supervisor.run({
      runId: 'r1',
      token: 't',
      context: 'c',
      modelRoute: 'turns.default',
      triggerPrompt: 'p',
    });
    await new Promise((r) => setTimeout(r, 20));
    process.off('unhandledRejection', onUnhandled);
    expect(exit.code).toBe(0);
    expect(slots.free).toBe(1);
    expect(unhandled).toEqual([]);
    expect(logs).toContain('run directory removal failed');
  });
});
