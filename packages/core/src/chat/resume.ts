import { complete, withTx, type Db, type JobClaim } from '@koinos/db';
import { startNextForPair } from '../runs/create.js';
import { emitReplyRequestEvent } from './reply-requests.js';

/**
 * `reply_request.resume` (DN-12): the next UTC day, a request stopped by a daily ceiling loses its
 * `resume_at` and its pair starts it. Clearing `resume_at` is the guard, so a redelivered job
 * starts nothing a second time. Returns true when this call resumed it.
 */
export function resumeReplyRequest(
  db: Db,
  replyRequestId: string,
  job?: JobClaim,
): Promise<boolean> {
  return withTx(db, async (tx) => {
    const row = await tx
      .updateTable('reply_request')
      .set({ resume_at: null })
      .where('id', '=', replyRequestId)
      .where('state', '=', 'queued')
      .where('resume_at', 'is not', null)
      .returningAll()
      .executeTakeFirst();
    if (row) {
      await emitReplyRequestEvent(tx, row, row.agent_principal_id, row.agent_principal_id);
      await startNextForPair(tx, row.room_id, row.agent_principal_id);
    }
    if (job) await complete(tx, job);
    return row !== undefined;
  });
}
