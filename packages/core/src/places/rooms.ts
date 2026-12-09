import { RoomAccess, RoomKind, RoomRole, type PrincipalRef, type RoomDto } from '@koinos/contracts';
import { int8ToNumber, type Db } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { check, type RoomOp, type RoomResource } from '../authz/check.js';
import { KoinosError } from '../errors.js';
import { principalRefs } from './principals.js';

/** Loads the room and the actor's membership as an authz resource. `not_found` when the room is absent. */
export async function loadRoomResource(
  db: Db,
  actor: Actor,
  roomId: string,
): Promise<RoomResource> {
  const room = await db
    .selectFrom('room')
    .select(['id', 'workspace_id'])
    .where('id', '=', roomId)
    .executeTakeFirst();
  if (!room) throw new KoinosError('not_found', 'Not found');
  const member = await db
    .selectFrom('room_member')
    .select('access')
    .where('room_id', '=', roomId)
    .where('principal_id', '=', actor.principalId)
    .executeTakeFirst();
  return {
    kind: 'room',
    roomId: room.id,
    workspaceId: room.workspace_id,
    membership: member ? RoomAccess.parse(member.access) : null,
  };
}

/** Loads the room resource and checks `op` for the actor. */
export async function authorizeRoom(
  db: Db,
  actor: Actor,
  roomId: string,
  op: RoomOp,
): Promise<RoomResource> {
  const resource = await loadRoomResource(db, actor, roomId);
  check(actor, op, resource);
  return resource;
}

/** `GET /rooms/:id`: the S0 fields (agents, Houses and handoffs come with later slices). */
export async function getRoom(db: Db, actor: Actor, roomId: string): Promise<RoomDto> {
  const resource = await authorizeRoom(db, actor, roomId, 'room.read');
  const room = await db
    .selectFrom('room')
    .selectAll()
    .where('id', '=', roomId)
    .where('workspace_id', '=', actor.workspaceId)
    .executeTakeFirstOrThrow();
  const members = await db
    .selectFrom('room_member')
    .select(['principal_id', 'access', 'roles'])
    .where('room_id', '=', roomId)
    .orderBy('created_at')
    .execute();
  const ids = [
    ...members.map((m) => m.principal_id),
    ...[room.lead_principal_id, room.controller_principal_id, room.master_agent_id].filter(
      (v): v is string => v !== null,
    ),
  ];
  const refs = await principalRefs(db, actor.workspaceId, ids);
  const ref = (id: string | null): PrincipalRef | null => (id ? (refs.get(id) ?? null) : null);
  const me = members.find((m) => m.principal_id === actor.principalId);
  return {
    id: room.id,
    houseId: room.house_id,
    kind: RoomKind.parse(room.kind),
    name: room.name,
    lead: ref(room.lead_principal_id),
    controller: ref(room.controller_principal_id),
    controlGeneration: room.control_generation,
    ownershipGeneration: room.ownership_generation,
    master: ref(room.master_agent_id),
    myAccess: resource.membership ?? 'direct',
    myRoles: (me?.roles ?? []).map((r) => RoomRole.parse(r)),
    members: members.flatMap((m) => {
      const principal = refs.get(m.principal_id);
      return principal
        ? [
            {
              principal,
              access: RoomAccess.parse(m.access),
              roles: m.roles.map((r) => RoomRole.parse(r)),
            },
          ]
        : [];
    }),
    judgmentsEnabled: room.judgments_enabled,
    lastSeq: int8ToNumber(room.last_seq),
  };
}
