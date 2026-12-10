import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { Slots } from './slots.js';
import type { Spawner } from './spawner.js';
import { RunSupervisor } from './supervisor.js';

describe('08 §3 wall clock is pause-aware', () => {
  it('does not stop a run that spent its time in paused_provider', async () => {
    const root = mkdtempSync(join(tmpdir(), 'koinos-sup-'));
    try {
      let finish: (e: { code: number | null; signal: string | null }) => void = () => {};
      const exit = new Promise<{ code: number | null; signal: string | null }>((res) => {
        finish = res;
      });
      const stdout = new Readable({ read() {} });
      const signals: string[] = [];
      const spawner: Spawner = () => ({
        pid: 1,
        stdout,
        exit,
        signal: (s) => {
          signals.push(s);
        },
      });
      const supervisor = new RunSupervisor({
        command: ['x'],
        mcpUrl: 'http://x',
        gatewayUrl: 'http://x',
        runsRoot: root,
        slots: new Slots(1),
        limits: () => ({ contextWindow: 1000, maxOutputTokens: 100 }),
        status: () => Promise.resolve({ state: 'paused_provider', tokenRevoked: false }),
        wallClockMs: 200,
        startTimeoutMs: 10_000,
        pollMs: 20,
        spawner,
        isolate: false,
        log: () => {},
      });
      const running = supervisor.run({
        runId: crypto.randomUUID(),
        token: 'kt_x',
        context: 'c',
        modelRoute: 'm',
        triggerPrompt: 'p',
      });
      await new Promise((res) => setTimeout(res, 700));
      expect(signals).toEqual([]);
      finish({ code: 0, signal: null });
      stdout.push(null);
      expect((await running).reason).toBeUndefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
