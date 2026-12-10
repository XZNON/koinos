import type { ApprovalDto, ApproveBody, ApprovalRetiredReason } from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import { sql } from 'kysely';
import type { Actor } from '../authz/actor.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { authorizeRoom } from '../places/rooms.js';
import { bindingEquals } from './binding.js';
import { approvalDto } from './dto.js';
import { assertRealPublisher } from './guards.js';
import { activeHoldCount } from './holds.js';
import { lockActionOrThrow, lockRoom } from './locks.js';
import { loadActionRoom } from './load.js';

export const APPROVE_ROUTE_ID = 'POST /actions/:id/approve';

export interface RetireFilter {
  workspaceId: string;
  actionIds?: readonly string[];
  roomIds?: readonly string[];
  taskId?: string;
  /** Only approvals given by this publisher. */
  publisherId?: string;
}

/** Who the `approval.retired` events are attributed to. */
export interface RetireBy {
  actorPrincipalId: string;
  realPrincipalId: string;
}

/**
 * Retires the matching `active` approvals in the caller's transaction and writes one
 * `approval.retired` event each (INV-12, INV-23). S8 calls it with `transfer`, S9 with `hold_placed`.
 * A `consumed` approval is never touched here: its claim already happened.
 */
export async function retireActiveApprovals(
  tx: Tx,
  filter: RetireFilter,
  reason: ApprovalRetiredReason,
  by: RetireBy,
): Promise<{ id: string; actionId: string; roomId: string }[]> {
  if (filter.actionIds?.length === 0 || filter.roomIds?.length === 0) return [];
  let actions = tx.selectFrom('action').select('id').where('workspace_id', '=', filter.workspaceId);
  if (filter.actionIds) actions = actions.where('id', 'in', [...filter.actionIds]);
  if (filter.roomIds) actions = actions.where('room_id', 'in', [...filter.roomIds]);
  if (filter.taskId) actions = actions.where('task_id', '=', filter.taskId);
  // Lock order (04 Lock order): the rooms of the affected approvals, sorted, before any approval
  // row, because `appendEvent` locks the room and a claim locks room, action, approval.
  let affected = tx
    .selectFrom('approval as p')
    .innerJoin('action as a', 'a.id', 'p.action_id')
    .select('a.room_id')
    .distinct()
    .where('p.workspace_id', '=', filter.workspaceId)
    .where('p.state', '=', 'active')
    .where('p.action_id', 'in', actions);
  if (filter.publisherId) {
    affected = affected.where('p.publisher_principal_id', '=', filter.publisherId);
  }
  const roomsToLock = (await affected.execute()).map((r) => r.room_id).sort();
  for (const roomId of roomsToLock) await lockRoom(tx, roomId);
  let update = tx
    .updateTable('approval')
    .set({ state: 'retired', retired_reason: reason, ended_at: sql`now()` })
    .where('workspace_id', '=', filter.workspaceId)
    .where('state', '=', 'active')
    .where('action_id', 'in', actions);
  if (filter.publisherId) update = update.where('publisher_principal_id', '=', filter.publisherId);
  const retired = await update.returning(['id', 'action_id']).execute();
  const out: { id: string; actionId: string; roomId: string }[] = [];
  for (const r of retired) {
    const action = await tx
      .selectFrom('action')
      .select('room_id')
      .where('id', '=', r.action_id)
      .executeTakeFirstOrThrow();
    await appendEvent(tx, {
      workspaceId: filter.workspaceId,
      roomId: action.room_id,
      kind: 'approval.retired',
      subjectKind: 'approval',
      subjectId: r.id,
      actorPrincipalId: by.actorPrincipalId,
      realPrincipalId: by.realPrincipalId,
      payload: { actionId: r.action_id, reason },
    });
    out.push({ id: r.id, actionId: r.action_id, roomId: action.room_id });
  }
  return out;
}

/**
 * `POST /actions/:id/approve` (05 Approval). Order: 404 (cannot read the room) → 403 (not a real
 * person with `publisher`) → receipt → 409 (action not `proposed`, an active hold, a body that
 * differs from the action's current revision, target or audience). Writes nothing on any failure.
 */
export function approveCommand(
  db: Db,
  actor: Actor,
  actionId: string,
  body: ApproveBody,
): Promise<CommandOutcome<ApprovalDto>> {
  return runCommand<ApprovalDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: APPROVE_ROUTE_ID,
      authorize: async (d) => {
        const roomId = await loadActionRoom(d, actor, actionId);
        await authorizeRoom(d, actor, roomId, 'room.read');
        await assertRealPublisher(d, actor, roomId);
      },
      params: { id: actionId },
      body,
    },
    async (tx) => {
      const action = await lockActionOrThrow(tx, actionId, actor.workspaceId);
      if (action.state !== 'proposed') {
        throw new KoinosError('conflict', 'Only a proposed send can be approved');
      }
      if (
        !bindingEquals(
          {
            artifactRevisionId: body.artifactRevisionId,
            target: body.target,
            audience: body.audience,
          },
          {
            artifactRevisionId: action.artifact_revision_id,
            target: action.target,
            audience: action.audience,
          },
        )
      ) {
        throw new KoinosError('conflict', 'The send changed; reload and approve again', {
          artifactRevisionId: action.artifact_revision_id,
        });
      }
      if ((await activeHoldCount(tx, actionId)) > 0) {
        throw new KoinosError('conflict', 'A hold blocks this send');
      }
      const existing = await tx
        .selectFrom('approval')
        .select('id')
        .where('action_id', '=', actionId)
        .where('state', 'in', ['active', 'consumed'])
        .executeTakeFirst();
      if (existing) throw new KoinosError('conflict', 'This send is already approved');
      const row = await tx
        .insertInto('approval')
        .values({
          workspace_id: actor.workspaceId,
          action_id: actionId,
          publisher_principal_id: actor.principalId,
          artifact_revision_id: action.artifact_revision_id,
          target: JSON.stringify(action.target),
          audience: JSON.stringify(action.audience),
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      await appendEvent(tx, {
        workspaceId: actor.workspaceId,
        roomId: action.room_id,
        kind: 'approval.created',
        subjectKind: 'approval',
        subjectId: row.id,
        actorPrincipalId: actor.principalId,
        realPrincipalId: actor.realPrincipalId,
        payload: { actionId, artifactRevisionId: row.artifact_revision_id },
      });
      return { status: 201, body: approvalDto(row) };
    },
  );
}
