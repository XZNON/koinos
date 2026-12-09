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

describe('enqueue', () => {
  it('INV-24 enqueue twice with one dedupe_key creates one job', async () => {
    const first = await enqueue(t.db, { lane: 'worker', kind: 'noop', dedupeKey: 'k1' });
    const second = await enqueue(t.db, { lane: 'worker', kind: 'noop', dedupeKey: 'k1' });
    expect(first.created).toBe(true);
    expect(second).toEqual({ id: first.id, created: false });
    const count = await t.db
      .selectFrom('job')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .executeTakeFirstOrThrow();
    expect(Number(count.n)).toBe(1);
  });

  it('jobs without a dedupe_key are all created', async () => {
    await enqueue(t.db, { lane: 'worker', kind: 'noop' });
    await enqueue(t.db, { lane: 'worker', kind: 'noop' });
    expect(await claim(t.db, 'worker', 10)).toHaveLength(2);
  });
});

describe('claim', () => {
  it('claims only its lane, only due jobs, and marks them claimed with a lock', async () => {
    const web = await enqueue(t.db, { lane: 'web', kind: 'action.reconcile' });
    const later = await enqueue(t.db, {
      lane: 'worker',
      kind: 'noop',
      runAt: new Date(Date.now() + 3_600_000),
    });
    const due = await enqueue(t.db, { lane: 'worker', kind: 'noop', payload: { a: 1 } });
    const claimed = await claim(t.db, 'worker', 10);
    expect(claimed.map((j) => j.id)).toEqual([due.id]);
    expect(claimed[0]).toMatchObject({ state: 'claimed', attempts: 1, payload: { a: 1 } });
    expect(claimed[0]?.locked_until).toBeInstanceOf(Date);
    expect((await jobRow(web.id)).state).toBe('queued');
    expect((await jobRow(later.id)).state).toBe('queued');
  });

  it('two concurrent claimers never claim the same job', async () => {
    const total = 20;
    for (let i = 0; i < total; i++) await enqueue(t.db, { lane: 'worker', kind: 'noop' });
    const batches = await Promise.all(Array.from({ length: 8 }, () => claim(t.db, 'worker', 5)));
    const ids = batches.flat().map((j) => j.id);
    expect(ids).toHaveLength(total);
    expect(new Set(ids).size).toBe(total);
  });

  it('an expired locked_until returns the job to queued', async () => {
    const { id } = await enqueue(t.db, { lane: 'worker', kind: 'noop' });
    const [first] = await claim(t.db, 'worker', 1, { lockSeconds: 60 });
    expect(first?.id).toBe(id);
    expect(await claim(t.db, 'worker', 1)).toHaveLength(0);
    await t.db
      .updateTable('job')
      .set({ locked_until: sql`now() - interval '1 second'` })
      .where('id', '=', id)
      .execute();
    const [again] = await claim(t.db, 'worker', 1);
    expect(again).toMatchObject({ id, state: 'claimed', attempts: 2 });
  });

  it('an expired job that used its last attempt is dead, not requeued', async () => {
    const { id } = await enqueue(t.db, { lane: 'worker', kind: 'noop', maxAttempts: 1 });
    await claim(t.db, 'worker', 1);
    await t.db
      .updateTable('job')
      .set({ locked_until: sql`now() - interval '1 second'` })
      .where('id', '=', id)
      .execute();
    expect(await claim(t.db, 'worker', 1)).toHaveLength(0);
    expect(await jobRow(id)).toMatchObject({ state: 'dead', last_error: 'lock expired' });
  });
});

describe('complete and fail', () => {
  it('complete marks a claimed job done and clears the lock', async () => {
    const { id } = await enqueue(t.db, { lane: 'worker', kind: 'noop' });
    await claim(t.db, 'worker', 1);
    await complete(t.db, { id, attempts: 1 });
    expect(await jobRow(id)).toMatchObject({ state: 'done', locked_until: null });
  });

  it('failure increments attempts and ends dead at max_attempts', async () => {
    const { id } = await enqueue(t.db, { lane: 'worker', kind: 'noop', maxAttempts: 3 });
    for (let attempt = 1; attempt <= 3; attempt++) {
      const [job] = await claim(t.db, 'worker', 1);
      expect(job).toMatchObject({ id, attempts: attempt });
      await fail(t.db, job as JobRow, `boom ${attempt}`);
      const row = await jobRow(id);
      expect(row.attempts).toBe(attempt);
      expect(row.last_error).toBe(`boom ${attempt}`);
      expect(row.state).toBe(attempt < 3 ? 'queued' : 'dead');
    }
    expect(await claim(t.db, 'worker', 1)).toHaveLength(0);
  });

  it('fail can delay the retry', async () => {
    const { id } = await enqueue(t.db, { lane: 'worker', kind: 'noop' });
    await claim(t.db, 'worker', 1);
    await fail(t.db, { id, attempts: 1 }, 'later', { retryDelaySeconds: 3600 });
    expect(await claim(t.db, 'worker', 1)).toHaveLength(0);
    expect((await jobRow(id)).state).toBe('queued');
  });

  it('complete and fail ignore a job that is not claimed', async () => {
    const { id } = await enqueue(t.db, { lane: 'worker', kind: 'noop' });
    await complete(t.db, { id, attempts: 1 });
    await fail(t.db, { id, attempts: 1 }, 'x');
    expect(await jobRow(id)).toMatchObject({ state: 'queued', attempts: 0 });
  });
});
