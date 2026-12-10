import type { Tx } from '@koinos/db';
import { startNextForPair } from '../runs/create.js';
import { canStartAttempt } from '../tasks/attempt-start.js';
import { activate } from '../tasks/lifecycle.js';
import { hasLiveAttempt, resumeAutomaticRestart } from '../tasks/recovery.js';
import type { HandoffRow } from './dto.js';
import type { By } from './shared.js';

/**
 * Starts what the freeze held back, after a `pending_checkpoint` transfer left that state (settled,
 * declined, cancelled or expired; #36 Q5): queued reply requests of a room target, an `active` task
 * whose start was skipped, and each `recovering` task whose automatic restart is unused (S7a's
 * `resumeAutomaticRestart`: only after a `failed` attempt, never after a person's stop, INV-20).
 * Tasks another transaction holds are skipped (they are being changed there and read the gate
 * afterwards), which keeps the lock order task, room.
 */
export async function resumeFrozenWork(tx: Tx, h: HandoffRow, by: By): Promise<void> {
  const who = { principalId: by.actorPrincipalId, realPrincipalId: by.realPrincipalId };
  let q = tx
    .selectFrom('task')
    .selectAll()
    .where('workspace_id', '=', h.workspace_id)
    .where('status', 'in', ['recovering', 'active'])
    .where('assignee_principal_id', 'is not', null)
    .orderBy('id')
    .forUpdate()
    .skipLocked();
  q = h.task_id ? q.where('id', '=', h.task_id) : q.where('room_id', '=', h.room_id ?? '');
  for (const task of await q.execute()) {
    if (await hasLiveAttempt(tx, task.id)) continue;
    if (task.status === 'recovering') await resumeAutomaticRestart(tx, task, who);
    // An `active` task with no attempt yet had its start skipped; one whose attempt just ended in this
    // transaction (the attempt-end hook settling) is about to move on, so it is left alone.
    else if (
      task.current_attempt_no === 0 &&
      (await canStartAttempt(tx, { kind: 'task', id: task.id }))
    ) {
      await activate(tx, task, 'accept', who);
    }
  }
  if (!h.room_id) return;
  const pairs = await tx
    .selectFrom('reply_request')
    .select('agent_principal_id')
    .distinct()
    .where('room_id', '=', h.room_id)
    .where('state', '=', 'queued')
    .orderBy('agent_principal_id')
    .execute();
  for (const p of pairs) await startNextForPair(tx, h.room_id, p.agent_principal_id);
}
