import type { Db } from '@koinos/db';
import { applySendOutcome } from './outcome.js';

/**
 * `action.dispatch_timeout` handler (INV-17): an action still `dispatching` 60 s after its claim
 * becomes `unknown` with a P0 and a reconcile job. A request that already finished left the state
 * alone, so this changes nothing then. A late `confirmed` is applied by `applySendOutcome`.
 */
export async function dispatchTimeout(db: Db, actionId: string): Promise<void> {
  await applySendOutcome(db, {
    actionId,
    outcome: { kind: 'unknown', reason: 'timeout', detail: 'No result within 60 s' },
  });
}

/**
 * The boot sweep (08 §8): every action still `dispatching` that was claimed before this process
 * started lost its request when the old process died, so it becomes `unknown` like a timeout. One
 * transaction per row; rows claimed after `processStartedAt` belong to this process and are left.
 * Safe to run twice. Returns the number of actions moved.
 */
export async function sweepDispatching(db: Db, processStartedAt: Date): Promise<number> {
  const rows = await db
    .selectFrom('action')
    .select('id')
    .where('state', '=', 'dispatching')
    .where('claimed_at', '<', processStartedAt)
    .execute();
  for (const row of rows) await dispatchTimeout(db, row.id);
  return rows.length;
}
