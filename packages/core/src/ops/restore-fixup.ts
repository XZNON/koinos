import type { Db } from '@koinos/db';
import { endRun } from '../runs/end.js';
import { applySendOutcome } from '../sends/outcome.js';

export interface RestoreFixupResult {
  actions: number;
  runs: number;
  jobs: number;
}

const RESTORE_DETAIL = 'Restored from a backup; the send may have happened after it';

/**
 * After a restore (12 section 5), repairs what a dump taken at an arbitrary moment cannot know.
 * Each row is its own transaction and a second run changes nothing:
 * - an action `dispatching` becomes `unknown` with a P0 to its publisher and a reconcile job. The
 *   send may have happened after the dump (D19), so nothing is ever resent automatically;
 * - a run `starting`, `running` or `paused_provider` ends `failed(worker_restart)` with its token
 *   revoked (INV-30). Queued runs have no token and no process, so they are left;
 * - a job `claimed` by a process that no longer exists goes back to `queued`.
 */
export async function restoreFixup(db: Db): Promise<RestoreFixupResult> {
  const actions = await db
    .selectFrom('action')
    .select('id')
    .where('state', '=', 'dispatching')
    .execute();
  for (const a of actions) {
    await applySendOutcome(db, {
      actionId: a.id,
      outcome: { kind: 'unknown', reason: 'timeout', detail: RESTORE_DETAIL },
    });
  }

  const live = await db
    .selectFrom('run')
    .select('id')
    .where('state', 'in', ['starting', 'running', 'paused_provider'])
    .execute();
  let runs = 0;
  for (const r of live) {
    if (await endRun(db, { runId: r.id, outcome: 'failed', error: 'worker_restart' })) runs++;
  }

  const claimed = await db.selectFrom('job').select('id').where('state', '=', 'claimed').execute();
  let jobs = 0;
  for (const j of claimed) {
    const moved = await db
      .updateTable('job')
      .set({ state: 'queued', locked_until: null })
      .where('id', '=', j.id)
      .where('state', '=', 'claimed')
      .returning('id')
      .executeTakeFirst();
    if (moved) jobs++;
  }
  return { actions: actions.length, runs, jobs };
}
