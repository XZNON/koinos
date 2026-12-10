import { endRun } from '@koinos/core';
import type { Db } from '@koinos/db';

/**
 * Worker start-up (08 §3): the single worker restarted, so every child died. Each run still
 * `starting`, `running` or `paused_provider` ends `failed(worker_restart)` with its token revoked,
 * and its reply request fails with a visible retry. Returns the number of runs ended.
 */
export async function sweepStaleRuns(db: Db): Promise<number> {
  const stale = await db
    .selectFrom('run')
    .select('id')
    .where('state', 'in', ['starting', 'running', 'paused_provider'])
    .execute();
  let ended = 0;
  for (const run of stale) {
    if (await endRun(db, { runId: run.id, outcome: 'failed', error: 'worker_restart' })) ended++;
  }
  return ended;
}
