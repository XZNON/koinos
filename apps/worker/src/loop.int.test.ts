import { enqueue } from '@koinos/db';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runLoop, runOnce } from './loop.js';

let t: TestDb;
let dir: string;
let hb: string;

beforeAll(async () => {
  t = await createTestDb();
  dir = await mkdtemp(path.join(os.tmpdir(), 'koinos-hb-'));
  hb = path.join(dir, 'worker.hb');
});
afterAll(async () => {
  await t.destroy();
  await rm(dir, { recursive: true, force: true });
});

const stateOf = async (id: string) =>
  (await t.db.selectFrom('job').select('state').where('id', '=', id).executeTakeFirstOrThrow())
    .state;

describe('worker loop', () => {
  it('a queued noop job ends done', async () => {
    const { id } = await enqueue(t.db, { lane: 'worker', kind: 'noop' });
    expect(await runOnce({ db: t.db, heartbeatPath: hb })).toBe(1);
    expect(await stateOf(id)).toBe('done');
  });

  it('a web-lane job is never claimed by the worker', async () => {
    const { id } = await enqueue(t.db, { lane: 'web', kind: 'action.reconcile' });
    await runOnce({ db: t.db, heartbeatPath: hb });
    expect(await stateOf(id)).toBe('queued');
  });

  it('a job of a kind without a handler is failed, not lost', async () => {
    const { id } = await enqueue(t.db, {
      lane: 'worker',
      kind: 'judgment.evaluate',
      maxAttempts: 1,
    });
    await runOnce({ db: t.db, heartbeatPath: hb });
    expect(await stateOf(id)).toBe('dead');
  });

  it('the heartbeat mtime advances every iteration and the loop stops on abort', async () => {
    const controller = new AbortController();
    const running = runLoop({ db: t.db, signal: controller.signal, pollMs: 50, heartbeatPath: hb });
    const seen: number[] = [];
    for (let i = 0; i < 3; i++) {
      await new Promise((r) => setTimeout(r, 150));
      seen.push((await stat(hb)).mtimeMs);
    }
    controller.abort();
    await running;
    expect(seen[1]).toBeGreaterThan(seen[0] ?? Infinity);
    expect(seen[2]).toBeGreaterThan(seen[1] ?? Infinity);
  });
});
