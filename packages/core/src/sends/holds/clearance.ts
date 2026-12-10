import type { Tx } from '@koinos/db';
import { roomRoleHolders, systemPrincipalId } from '../../authz/roles.js';
import { writeNotification } from '../../notifications/write.js';
import { insertSourceHold } from './place.js';

/**
 * Places a clearance hold for every effective cite whose publication has `allow_external = false`
 * (05 Hold, INV-14), in any publication state: the text already crossed rooms. `cites` is the
 * revision's effective set, so a run that omitted `cites` is still held. Lock order: the caller holds
 * the room; this takes `publication FOR SHARE` (ordered by ID) before `insertHold` locks the action,
 * so a grant (`publication FOR UPDATE`) either lands before this read (nothing is placed) or waits
 * for this transaction and then clears the hold it placed. A new hold notifies each disclosure owner
 * of the source room (P1).
 */
export async function placeClearanceHolds(
  tx: Tx,
  action: { id: string; workspaceId: string },
  revision: { id: string; cites: readonly string[] },
): Promise<void> {
  if (revision.cites.length === 0) return;
  const pubs = await tx
    .selectFrom('publication as p')
    .innerJoin('room as r', 'r.id', 'p.source_room_id')
    .select(['p.id', 'p.source_room_id', 'p.allow_external', 'r.name'])
    .where('p.workspace_id', '=', action.workspaceId)
    .where('p.id', 'in', [...revision.cites])
    .orderBy('p.id')
    .forShare()
    .execute();
  const needed = pubs.filter((p) => !p.allow_external);
  if (needed.length === 0) return;
  const system = await systemPrincipalId(tx, action.workspaceId);
  const actionRoom = await tx
    .selectFrom('action')
    .select('room_id')
    .where('id', '=', action.id)
    .executeTakeFirstOrThrow();
  for (const p of needed) {
    const holdId = await insertSourceHold(tx, {
      kind: 'clearance',
      workspaceId: action.workspaceId,
      actionId: action.id,
      reason: `Guest clearance needed from ${p.name}`,
      placedBy: system,
      publicationId: p.id,
      by: { actorPrincipalId: system, realPrincipalId: system },
    });
    if (!holdId) continue;
    for (const owner of await roomRoleHolders(
      tx,
      action.workspaceId,
      p.source_room_id,
      'disclosure_owner',
    )) {
      await writeNotification(tx, {
        workspaceId: action.workspaceId,
        principalId: owner,
        priority: 1,
        kind: 'hold.clearance',
        roomId: actionRoom.room_id,
        subjectKind: 'hold',
        subjectId: holdId,
        dedupeKey: `hold.clearance:${holdId}:${owner}`,
      });
    }
  }
}
