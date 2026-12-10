import type { Tx } from '@koinos/db';
import { writeNotification } from '../notifications/write.js';
import { retireActiveApprovals } from '../sends/approvals.js';
import type { HandoffRow } from './dto.js';
import { closeHandoff, type By } from './shared.js';
import type { LockedTarget } from './target.js';

/**
 * Settles a transfer in the caller's transaction, with the target already locked (task, room, then
 * the handoff; Q7): the room lead or task owner becomes the recipient, the controller goes back to
 * the owner (Q1), both generations move up by one, every active approval in the target is retired
 * with reason `transfer` even when its draft is unchanged (D15, INV-15) with a P1 to its publisher,
 * the handoff becomes `accepted`, and what the freeze held back resumes (via `closeHandoff`).
 */
export async function settleTransfer(
  tx: Tx,
  h: HandoffRow,
  target: LockedTarget,
  by: By,
  /** The task whose attempt ends in this transaction; resume leaves it alone. */
  exceptTaskId?: string,
): Promise<HandoffRow> {
  if (target.kind === 'task') {
    await tx
      .updateTable('task')
      .set((eb) => ({
        owner_principal_id: h.to_principal_id,
        controller_principal_id: null,
        control_generation: eb('control_generation', '+', 1),
        ownership_generation: eb('ownership_generation', '+', 1),
      }))
      .where('id', '=', target.id)
      .execute();
  } else {
    await tx
      .updateTable('room')
      .set((eb) => ({
        lead_principal_id: h.to_principal_id,
        controller_principal_id: null,
        control_generation: eb('control_generation', '+', 1),
        ownership_generation: eb('ownership_generation', '+', 1),
      }))
      .where('id', '=', target.id)
      .execute();
  }
  const filter =
    target.kind === 'task'
      ? { workspaceId: h.workspace_id, taskId: target.id }
      : { workspaceId: h.workspace_id, roomIds: [target.id] };
  const retired = await retireActiveApprovals(tx, filter, 'transfer', by);
  if (retired.length > 0) {
    const publishers = await tx
      .selectFrom('approval')
      .select(['id', 'publisher_principal_id'])
      .where(
        'id',
        'in',
        retired.map((r) => r.id),
      )
      .execute();
    const publisherOf = new Map(publishers.map((p) => [p.id, p.publisher_principal_id]));
    for (const r of retired) {
      const publisher = publisherOf.get(r.id);
      if (!publisher) continue;
      await writeNotification(tx, {
        workspaceId: h.workspace_id,
        principalId: publisher,
        priority: 1,
        kind: 'approval.retired',
        roomId: r.roomId,
        subjectKind: 'action',
        subjectId: r.actionId,
        dedupeKey: `approval.retired:${r.id}`,
      });
    }
  }
  return closeHandoff(tx, h, target, 'accepted', by, exceptTaskId ? { exceptTaskId } : {});
}
