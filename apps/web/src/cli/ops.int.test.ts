import { enqueue } from '@koinos/db';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runCli, type CliIo } from './run.js';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

async function cli(argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = {
    stdout: (l) => out.push(l),
    stderr: (l) => err.push(l),
    env: { DATABASE_URL: t.url, SECRET_CANARY: 'canary-value-1' },
  };
  const code = await runCli(argv, io);
  return { code, out, err };
}

describe('operator CLI: ops', () => {
  it('ops status prints each scope spent against ceiling, lanes, runs and unknown actions, and no env value', async () => {
    const day = new Date().toISOString().slice(0, 10);
    await t.db
      .insertInto('spend_day')
      .values({
        scope: 'global',
        day: new Date(day),
        ceiling_microusd: '25000000',
        spent_microusd: '123',
      })
      .execute();
    const r = await cli(['ops', 'status']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('spend global spent=123 reserved=0 ceiling=25000000 micro-USD');
    expect(r.out.some((l) => l.startsWith('jobs worker queued='))).toBe(true);
    expect(r.out.some((l) => l.startsWith('jobs web queued='))).toBe(true);
    expect(r.out).toContain('actions unknown=0');
    expect(r.out.join('\n')).not.toContain('canary-value-1');
  });

  it('ops jobs lists dead jobs by ID, kind and lane; --retry queues a dead job and refuses a queued one', async () => {
    const dead = await enqueue(t.db, { lane: 'worker', kind: 'noop', dedupeKey: 'dead-1' });
    await t.db
      .updateTable('job')
      .set({ state: 'dead', attempts: 5 })
      .where('id', '=', dead.id)
      .execute();
    const live = await enqueue(t.db, { lane: 'worker', kind: 'noop', dedupeKey: 'live-1' });
    const listed = await cli(['ops', 'jobs']);
    expect(listed.out).toEqual([`${dead.id} noop worker`]);

    const retried = await cli(['ops', 'jobs', '--retry', dead.id]);
    expect(retried.code).toBe(0);
    const row = await t.db
      .selectFrom('job')
      .select(['state', 'attempts'])
      .where('id', '=', dead.id)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ state: 'queued', attempts: 0 });
    const refused = await cli(['ops', 'jobs', '--retry', live.id]);
    expect(refused.code).not.toBe(0);
  });
});
