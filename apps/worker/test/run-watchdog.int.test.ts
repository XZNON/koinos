import { gatewayRunOutcomes } from '@koinos/core';
import type { JobRow } from '@koinos/db';
import { claimedRun, createTestDb, type TestDb } from '@koinos/testkit/web-app';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runWatchdogHandler } from '../src/handlers/run-watchdog.js';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

const handler = runWatchdogHandler({ stop: () => Promise.resolve(null) });
const jobFor = (runId: string, creditedMs?: number) =>
  ({
    payload: { runId, ...(creditedMs !== undefined ? { creditedMs } : {}) },
  }) as unknown as JobRow;
const stateOf = async (runId: string) =>
  t.db
    .selectFrom('run')
    .select(['state', 'error'])
    .where('id', '=', runId)
    .executeTakeFirstOrThrow();

describe('run.watchdog and paused time', () => {
  it('INV-20 a run that paused for N s is rescheduled by N s, not failed; a run that never paused fails wall_clock', async () => {
    const paused = await claimedRun(t.db);
    const outcomes = gatewayRunOutcomes(t.db);
    await outcomes.pause(paused.runId);
    await t.db
      .updateTable('event')
      .set({ created_at: new Date(Date.now() - 120_000) })
      .where('subject_id', '=', paused.runId)
      .where('kind', '=', 'run.paused_provider')
      .execute();
    await outcomes.resume(paused.runId);

    await handler({ db: t.db, job: jobFor(paused.runId) });
    expect((await stateOf(paused.runId)).state).toBe('running');
    const next = await t.db
      .selectFrom('job')
      .select(['run_at', 'payload'])
      .where('kind', '=', 'run.watchdog')
      .where('dedupe_key', 'like', `run.watchdog:${paused.runId}:%`)
      .executeTakeFirstOrThrow();
    const delay = next.run_at.getTime() - Date.now();
    expect(delay).toBeGreaterThan(110_000);
    expect(delay).toBeLessThan(130_000);
    const credited = (next.payload as { creditedMs: number }).creditedMs;

    // Fired again with the pause credited: nothing left to add, so the wall clock applies.
    await handler({ db: t.db, job: jobFor(paused.runId, credited) });
    expect(await stateOf(paused.runId)).toEqual({ state: 'failed', error: 'wall_clock' });

    const plain = await claimedRun(t.db);
    await handler({ db: t.db, job: jobFor(plain.runId) });
    expect(await stateOf(plain.runId)).toEqual({ state: 'failed', error: 'wall_clock' });
  });
});
