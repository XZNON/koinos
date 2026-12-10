import type { ActionDto, ConfirmBody } from '@koinos/contracts';
import { enqueue, type Db, type Tx } from '@koinos/db';
import { sql } from 'kysely';
import type { Actor } from '../authz/actor.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { authorizeRoom } from '../places/rooms.js';
import { bindingEquals } from './binding.js';
import { actionDto, type ActionRow } from './dto.js';
import { assertRealPublisher, holdsPublisher } from './guards.js';
import { activeHoldCount } from './holds.js';
import { loadActionRoom } from './load.js';

export const CONFIRM_ROUTE_ID = 'POST /actions/:id/confirm';

/** Seconds after the claim at which `action.dispatch_timeout` fires (05 Action). */
export const DISPATCH_TIMEOUT_SECONDS = 60;

/**
 * The atomic dispatch claim (INV-13, INV-23): in the caller's transaction, `proposed` becomes
 * `dispatching` for the publisher whose active approval matches the action's current revision,
 * target and audience, with no active hold. The approval is consumed, the `action.dispatch_timeout`
 * job and the event are written in the same transaction. Every failed guard is `409 conflict`
 * and changes nothing. Returns the claimed row.
 */
export async function claimDispatch(
  tx: Tx,
  actor: Actor,
  actionId: string,
  approvalId: string,
): Promise<ActionRow> {
  // Lock order task, room, action, approval (#36 Q7): the room first, as a hold or a save does.
  const home = await tx
    .selectFrom('action')
    .select('room_id')
    .where('id', '=', actionId)
    .where('workspace_id', '=', actor.workspaceId)
    .executeTakeFirst();
  if (home) {
    await tx.selectFrom('room').select('id').where('id', '=', home.room_id).forUpdate().execute();
  }
  const action = await tx
    .selectFrom('action')
    .selectAll()
    .where('id', '=', actionId)
    .where('workspace_id', '=', actor.workspaceId)
    .forUpdate()
    .executeTakeFirst();
  if (!action) throw new KoinosError('not_found', 'Not found');
  if (action.state !== 'proposed') {
    throw new KoinosError('conflict', 'This send was already claimed or closed');
  }
  const approval = await tx
    .selectFrom('approval')
    .selectAll()
    .where('id', '=', approvalId)
    .where('action_id', '=', actionId)
    .where('workspace_id', '=', actor.workspaceId)
    .forUpdate()
    .executeTakeFirst();
  if (
    !approval ||
    approval.state !== 'active' ||
    approval.publisher_principal_id !== actor.principalId ||
    !bindingEquals(
      {
        artifactRevisionId: approval.artifact_revision_id,
        target: approval.target,
        audience: approval.audience,
      },
      {
        artifactRevisionId: action.artifact_revision_id,
        target: action.target,
        audience: action.audience,
      },
    )
  ) {
    throw new KoinosError('conflict', 'Your approval is not current; approve again');
  }
  if (!(await holdsPublisher(tx, actor.workspaceId, action.room_id, actor.principalId))) {
    throw new KoinosError('conflict', 'You no longer hold publisher in this room');
  }
  if ((await activeHoldCount(tx, actionId)) > 0) {
    throw new KoinosError('conflict', 'A hold blocks this send');
  }
  const claimed = await tx
    .updateTable('action')
    .set({
      state: 'dispatching',
      claimed_by: actor.principalId,
      claimed_at: sql<Date>`now()`,
      version: sql`version + 1`,
    })
    .where('id', '=', actionId)
    .where('state', '=', 'proposed')
    .returningAll()
    .executeTakeFirst();
  if (!claimed || !claimed.claimed_at) {
    throw new KoinosError('conflict', 'This send was already claimed or closed');
  }
  await tx
    .updateTable('approval')
    .set({ state: 'consumed', ended_at: sql`now()` })
    .where('id', '=', approvalId)
    .where('state', '=', 'active')
    .execute();
  await enqueue(tx, {
    lane: 'web',
    kind: 'action.dispatch_timeout',
    workspaceId: actor.workspaceId,
    payload: { action_id: actionId },
    dedupeKey: `action.dispatch_timeout:${actionId}`,
    runAt: new Date(claimed.claimed_at.getTime() + DISPATCH_TIMEOUT_SECONDS * 1000),
  });
  await appendEvent(tx, {
    workspaceId: actor.workspaceId,
    roomId: action.room_id,
    kind: 'action.state_changed',
    subjectKind: 'action',
    subjectId: actionId,
    actorPrincipalId: actor.principalId,
    realPrincipalId: actor.realPrincipalId,
    payload: { actionId, from: 'proposed', to: 'dispatching' },
  });
  return claimed;
}

/**
 * `POST /actions/:id/confirm`, claim half (S6a): 404 → 403 (real publisher) → 403
 * `forge_invocation_required` (DN-4: the request carries the publisher's Forge user token) →
 * receipt → 409. The claim commits here; S6b performs the connector call after it and updates the
 * stored receipt body with the outcome (ruling 3). No connector is called in S6a.
 */
export function confirmClaimCommand(
  db: Db,
  actor: Actor,
  actionId: string,
  body: ConfirmBody,
  request: { hasForgeUserToken: boolean; precheck?: (db: Db) => Promise<void> },
): Promise<CommandOutcome<ActionDto>> {
  return runCommand<ActionDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: CONFIRM_ROUTE_ID,
      authorize: async (d) => {
        const roomId = await loadActionRoom(d, actor, actionId);
        await authorizeRoom(d, actor, roomId, 'room.read');
        await assertRealPublisher(d, actor, roomId);
        if (!request.hasForgeUserToken) {
          throw new KoinosError(
            'forge_invocation_required',
            'Confirm this send from the Koinos page inside Jira',
          );
        }
        await request.precheck?.(d);
      },
      params: { id: actionId },
      body,
    },
    async (tx) => {
      const claimed = await claimDispatch(tx, actor, actionId, body.approvalId);
      return { status: 200, body: await actionDto(tx, actor, claimed) };
    },
  );
}
