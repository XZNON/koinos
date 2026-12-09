import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { claim, complete, enqueue, fail, type JobRow } from './jobs.js';
import { createTestDb, type TestDb } from './testing/index.js';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});
beforeEach(async () => {
  await t.db.deleteFrom('job').execute();
});

const jobRow = (id: string) =>
  t.db.selectFrom('job').selectAll().where('id', '=', id).executeTakeFirstOrThrow();

/** Claims a job, lets its lock expire, and claims it again as another worker. */
async function reclaimed() {
  const { id } = await enqueue(t.db, { lane: 'worker', kind: 'noop' });
  const [stale] = await claim(t.db, 'worker', 1);
  await t.db
    .updateTable('job')
    .set({ locked_until: sql`now() - interval '1 second'` })
    .where('id', '=', id)
    .execute();
  const [current] = await claim(t.db, 'worker', 1);
  return { id, stale: stale as JobRow, current: current as JobRow };
}

describe('claim fencing', () => {
  it('a stale claimer cannot complete or fail a re-claimed job', async () => {
    const { id, stale } = await reclaimed();
    expect(await complete(t.db, stale)).toBe(false);
    expect(await fail(t.db, stale, 'late')).toBe(false);
    expect(await jobRow(id)).toMatchObject({ state: 'claimed', attempts: 2, last_error: null });
  });

  it('the current claimer still fails and completes', async () => {
    const a = await reclaimed();
    expect(await fail(t.db, a.current, 'real')).toBe(true);
    expect(await jobRow(a.id)).toMatchObject({ state: 'queued', last_error: 'real' });
    const [again] = await claim(t.db, 'worker', 1);
    expect(await complete(t.db, again as JobRow)).toBe(true);
    expect((await jobRow(a.id)).state).toBe('done');
  });
});
