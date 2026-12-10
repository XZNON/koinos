import { withTx, type Db } from '@koinos/db';
import { settleReadyTransfers } from './hooks.js';

/**
 * Boot sweep (08 §8): a transfer left in `pending_checkpoint` whose target is already quiet (the
 * hook never ran, or the process died) settles now. Settling is guarded by state, so running it
 * twice changes nothing. Returns the number of transfers still pending afterwards.
 */
export async function sweepPendingTransfers(db: Db): Promise<number> {
  const pending = await db
    .selectFrom('handoff')
    .select(['workspace_id', 'room_id', 'task_id'])
    .where('kind', '=', 'transfer')
    .where('state', '=', 'pending_checkpoint')
    .orderBy('id')
    .execute();
  for (const h of pending) {
    await withTx(db, (tx) =>
      settleReadyTransfers(tx, h.workspace_id, { taskId: h.task_id, roomId: h.room_id }),
    );
  }
  const left = await db
    .selectFrom('handoff')
    .select('id')
    .where('kind', '=', 'transfer')
    .where('state', '=', 'pending_checkpoint')
    .execute();
  return left.length;
}
