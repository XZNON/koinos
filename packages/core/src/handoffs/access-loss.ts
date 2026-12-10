import { writeNotification } from '../notifications/write.js';
import { registerAccessLossHook } from '../places/access-loss-hooks.js';
import { stateAfterAccessLoss } from './rules.js';
import { closeHandoff, hasDirectAccess, lockHandoff } from './shared.js';
import { setController } from './target.js';

let registered = false;

/**
 * Q10: when a grantor or a recipient loses direct access to a handoff's room, the open handoff ends
 * in the same transaction as the loss: an offer is `cancelled`, an active lease `revoked` with the
 * controller back to the owner and `control_generation + 1`. A lost role alone (the person still
 * reaches the room) ends nothing. Idempotent registration.
 */
export function registerHandoffAccessLossHook(): void {
  if (registered) return;
  registered = true;
  registerAccessLossHook(async (tx, event) => {
    if (event.roomIds.length === 0) return;
    const open = await tx
      .selectFrom('handoff as h')
      .leftJoin('task as t', 't.id', 'h.task_id')
      .select(['h.id', 'h.room_id', 't.room_id as task_room_id'])
      .where('h.workspace_id', '=', event.workspaceId)
      .where('h.state', 'in', ['offered', 'active', 'pending_checkpoint'])
      .where((eb) =>
        eb.or([
          eb('h.from_principal_id', '=', event.principalId),
          eb('h.to_principal_id', '=', event.principalId),
        ]),
      )
      .where((eb) =>
        eb.or([eb('h.room_id', 'in', event.roomIds), eb('t.room_id', 'in', event.roomIds)]),
      )
      .orderBy('h.id')
      .execute();
    for (const found of open) {
      const roomId = found.room_id ?? found.task_room_id;
      if (!roomId) continue;
      if (await hasDirectAccess(tx, event.workspaceId, event.principalId, roomId)) continue;
      const seen = await tx
        .selectFrom('handoff')
        .selectAll()
        .where('id', '=', found.id)
        .executeTakeFirstOrThrow();
      const { handoff, target } = await lockHandoff(tx, seen);
      const to = stateAfterAccessLoss(handoff.state as never);
      if (!to) continue;
      const by = { actorPrincipalId: event.principalId, realPrincipalId: event.principalId };
      await closeHandoff(tx, handoff, target, to, by);
      // A transfer that was waiting on its checkpoint ends with no control change: tell the offerer (Q10).
      if (handoff.state === 'pending_checkpoint') {
        await writeNotification(tx, {
          workspaceId: event.workspaceId,
          principalId: handoff.from_principal_id,
          priority: 1,
          kind: 'handoff.cancelled',
          roomId: target.roomId,
          subjectKind: 'handoff',
          subjectId: handoff.id,
          dedupeKey: `handoff.cancelled:${handoff.id}`,
        });
      }
      if (handoff.state === 'active') await setController(tx, target, null);
    }
  });
}

registerHandoffAccessLossHook();
