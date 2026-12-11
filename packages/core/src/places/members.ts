import { RoomRole, type RoomMemberDto, type SetMemberBody } from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { assertAddableAgent } from '../agents/read.js';
import { authorizeRoom } from '../authz/load.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { runAccessLossHooks } from './access-loss-hooks.js';
import { lockHandoffTasks } from './handoff-locks.js';
import { principalRefs } from './principals.js';

export const SET_MEMBER_ROUTE_ID = 'PUT /rooms/:id/members/:principalId';
export const REMOVE_MEMBER_ROUTE_ID = 'DELETE /rooms/:id/members/:principalId';

const notFound = (): KoinosError => new KoinosError('not_found', 'Not found');

/** `PUT /rooms/:id/members/:principalId`: the lead sets a member's access and roles. */
export function setMemberCommand(
  db: Db,
  actor: Actor,
  roomId: string,
  principalId: string,
  body: SetMemberBody,
): Promise<CommandOutcome<RoomMemberDto>> {
  const authorize = async (d: Db): Promise<void> => {
    await authorizeRoom(d, actor, roomId, 'room.members.set');
  };
  return runCommand<RoomMemberDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: SET_MEMBER_ROUTE_ID,
      authorize,
      params: { id: roomId, principalId },
      body,
    },
    async (tx) => {
      await authorize(tx);
      // Tasks before rooms (Q7): the access-loss hook may end a handoff of this person.
      await lockHandoffTasks(tx, actor.workspaceId, principalId);
      const room = await tx
        .selectFrom('room')
        .select(['house_id', 'lead_principal_id'])
        .where('id', '=', roomId)
        .where('workspace_id', '=', actor.workspaceId)
        .executeTakeFirstOrThrow();
      const target = await tx
        .selectFrom('principal as p')
        .leftJoin('house_grant as g', (j) =>
          j.onRef('g.principal_id', '=', 'p.id').on('g.house_id', '=', room.house_id),
        )
        .select(['p.id', 'p.kind', 'p.status', 'g.level as g_level'])
        .where('p.id', '=', principalId)
        .where('p.workspace_id', '=', actor.workspaceId)
        .executeTakeFirst();
      if (!target) throw notFound();
      if (target.status !== 'active' || target.kind === 'system') {
        throw new KoinosError('validation_failed', 'This principal cannot be a room member');
      }
      if (target.kind === 'agent') await assertAddableAgent(tx, principalId);
      if (target.kind === 'user' && !target.g_level) {
        throw new KoinosError('validation_failed', 'Members must hold a grant in the House');
      }
      // A full grant wins over any row (ruling 2), and the lead keeps reading.
      if (
        body.access === 'ask_only' &&
        (target.g_level === 'full' || principalId === room.lead_principal_id)
      ) {
        throw new KoinosError(
          'validation_failed',
          'This member cannot be limited to ask only; give an explicit grant instead',
        );
      }
      const old = await tx
        .selectFrom('room_member')
        .select(['roles', 'access'])
        .where('room_id', '=', roomId)
        .where('principal_id', '=', principalId)
        .forUpdate()
        .executeTakeFirst();
      const roles = [...new Set(body.roles)];
      const roleStrings: string[] = roles;
      await tx
        .insertInto('room_member')
        .values({
          workspace_id: actor.workspaceId,
          room_id: roomId,
          principal_id: principalId,
          access: body.access,
          roles,
          added_by: actor.principalId,
        })
        .onConflict((oc) =>
          oc.columns(['room_id', 'principal_id']).doUpdateSet({ access: body.access, roles }),
        )
        .execute();
      const lostRoles = (old?.roles ?? [])
        .filter((r) => !roleStrings.includes(r))
        .map((r) => RoomRole.parse(r));
      // A direct member limited to `ask_only` loses reading the room, with or without a role.
      const limited = old?.access === 'direct' && body.access === 'ask_only';
      if (lostRoles.length > 0 || limited) {
        await runAccessLossHooks(tx, {
          workspaceId: actor.workspaceId,
          principalId,
          roomIds: [roomId],
          lostRoles,
        });
      }
      await appendEvent(tx, {
        workspaceId: actor.workspaceId,
        roomId,
        kind: 'room_member.set',
        subjectKind: 'room_member',
        subjectId: principalId,
        actorPrincipalId: actor.principalId,
        realPrincipalId: actor.realPrincipalId,
        payload: { principalId, access: body.access, roles },
      });
      const refs = await principalRefs(tx, actor.workspaceId, [principalId]);
      const principal = refs.get(principalId);
      if (!principal) throw notFound();
      return {
        status: 200,
        body: {
          principal,
          access: body.access,
          roles: roles.map((r) => RoomRole.parse(r)),
          via: 'member',
        },
      };
    },
  );
}

/**
 * `DELETE /rooms/:id/members/:principalId` (ruling 17): the lead or a House admin removes anyone,
 * any member removes themselves, and nobody removes the lead (`conflict`).
 */
export function removeMemberCommand(
  db: Db,
  actor: Actor,
  roomId: string,
  principalId: string,
  commandKey: string,
): Promise<CommandOutcome<null>> {
  const authorize = async (d: Db): Promise<void> => {
    await authorizeRoom(d, actor, roomId, 'room.members.remove', principalId);
  };
  return runCommand<null>(
    db,
    {
      principalId: actor.principalId,
      commandKey,
      routeId: REMOVE_MEMBER_ROUTE_ID,
      authorize,
      params: { id: roomId, principalId },
    },
    async (tx) => {
      await authorize(tx);
      await lockHandoffTasks(tx, actor.workspaceId, principalId);
      const room = await tx
        .selectFrom('room')
        .select('lead_principal_id')
        .where('id', '=', roomId)
        .where('workspace_id', '=', actor.workspaceId)
        .executeTakeFirstOrThrow();
      if (room.lead_principal_id === principalId) {
        throw new KoinosError('conflict', 'Reassign the lead before removing them', {
          current: { state: 'lead' },
        });
      }
      // INV-31: a helper's one row goes only with the end of its task, never by hand.
      const helper = await tx
        .selectFrom('agent_definition')
        .select('id')
        .where('principal_id', '=', principalId)
        .where('scope', '=', 'task')
        .where('status', '<>', 'retired')
        .limit(1)
        .executeTakeFirst();
      if (helper) {
        throw new KoinosError('conflict', 'A helper leaves when its task ends', {
          current: { state: 'helper' },
        });
      }
      const removed = await tx
        .deleteFrom('room_member')
        .where('room_id', '=', roomId)
        .where('workspace_id', '=', actor.workspaceId)
        .where('principal_id', '=', principalId)
        .returning('roles')
        .executeTakeFirst();
      if (!removed) throw notFound();
      await removeRowsSideEffects(tx, actor, principalId, [{ roomId, roles: removed.roles }]);
      return { status: 204, body: null };
    },
  );
}

/** Events and access-loss hooks for member rows that were just deleted, in the caller's transaction. */
export async function removeRowsSideEffects(
  tx: Tx,
  actor: Actor,
  principalId: string,
  removed: { roomId: string; roles: string[] }[],
  /** Rooms the principal may have lost access to, rows or not (a revoked full House grant). */
  hookRoomIds: string[] = removed.map((r) => r.roomId),
): Promise<void> {
  if (removed.length === 0 && hookRoomIds.length === 0) return;
  const lostRoles = [...new Set(removed.flatMap((r) => r.roles))].map((r) => RoomRole.parse(r));
  await runAccessLossHooks(tx, {
    workspaceId: actor.workspaceId,
    principalId,
    roomIds: hookRoomIds,
    lostRoles,
  });
  for (const r of removed) {
    await appendEvent(tx, {
      workspaceId: actor.workspaceId,
      roomId: r.roomId,
      kind: 'room_member.removed',
      subjectKind: 'room_member',
      subjectId: principalId,
      actorPrincipalId: actor.principalId,
      realPrincipalId: actor.realPrincipalId,
      payload: { principalId },
    });
  }
}
