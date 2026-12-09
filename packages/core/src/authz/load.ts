import { HouseLevel, RoomAccess, RoomKind } from '@koinos/contracts';
import type { Db } from '@koinos/db';
import { KoinosError } from '../errors.js';
import type { Actor } from './actor.js';
import type { GrantFact, RoomFacts } from './access.js';
import {
  check,
  type HouseOp,
  type HouseResource,
  type RoomOp,
  type RoomResource,
} from './check.js';

const notFound = (): KoinosError => new KoinosError('not_found', 'Not found');

interface FactRow {
  id: string;
  workspace_id: string;
  house_id: string | null;
  kind: string;
  owner_principal_id: string | null;
  lead_principal_id: string | null;
  m_access: string | null;
  g_level: string | null;
  g_admin: boolean | null;
  p_acts_for: string | null;
}

const toGrant = (level: string | null, isAdmin: boolean | null): GrantFact | null =>
  level ? { level: HouseLevel.parse(level), isAdmin: isAdmin ?? false } : null;

/**
 * One SQL query: the room, the principal's row and the principal's grant in the room's House,
 * always filtered by `workspace_id`. `null` for a missing room, another workspace or an inactive
 * principal. Every access decision starts here, for the actor and for any other principal.
 */
export async function loadRoomFacts(
  db: Db,
  workspaceId: string,
  principalId: string,
  roomId: string,
): Promise<{ facts: RoomFacts; row: FactRow } | null> {
  const row = await db
    .selectFrom('room as r')
    .innerJoin('principal as p', (j) =>
      j
        .on('p.id', '=', principalId)
        .onRef('p.workspace_id', '=', 'r.workspace_id')
        .on('p.status', '=', 'active'),
    )
    .leftJoin('room_member as m', (j) =>
      j.onRef('m.room_id', '=', 'r.id').on('m.principal_id', '=', principalId),
    )
    .leftJoin('house_grant as g', (j) =>
      j.onRef('g.house_id', '=', 'r.house_id').on('g.principal_id', '=', principalId),
    )
    .select([
      'r.id',
      'r.workspace_id',
      'r.house_id',
      'r.kind',
      'r.owner_principal_id',
      'r.lead_principal_id',
      'm.access as m_access',
      'g.level as g_level',
      'g.is_admin as g_admin',
      'p.acts_for_principal_id as p_acts_for',
    ])
    .where('r.id', '=', roomId)
    .where('r.workspace_id', '=', workspaceId)
    .executeTakeFirst();
  if (!row) return null;
  return {
    row,
    facts: {
      kind: 'room',
      workspaceId: row.workspace_id,
      principalWorkspaceId: workspaceId,
      principalId,
      principalActsFor: row.p_acts_for,
      roomKind: RoomKind.parse(row.kind),
      ownerPrincipalId: row.owner_principal_id,
      leadPrincipalId: row.lead_principal_id,
      membership: row.m_access ? RoomAccess.parse(row.m_access) : null,
      grant: toGrant(row.g_level, row.g_admin),
    },
  };
}

/** Loads the room and the actor's row and grant as an authz resource. `not_found` when absent. */
export async function loadRoomResource(
  db: Db,
  actor: Actor,
  roomId: string,
  targetPrincipalId?: string,
): Promise<RoomResource> {
  const loaded = await loadRoomFacts(db, actor.workspaceId, actor.principalId, roomId);
  if (!loaded) throw notFound();
  const { facts } = loaded;
  return {
    kind: 'room',
    roomId,
    workspaceId: facts.workspaceId,
    membership: facts.membership,
    roomKind: facts.roomKind,
    ownerPrincipalId: facts.ownerPrincipalId,
    leadPrincipalId: facts.leadPrincipalId,
    actorActsFor: facts.principalActsFor,
    grant: facts.grant,
    ...(targetPrincipalId ? { targetPrincipalId } : {}),
  };
}

/** Loads the room resource and checks `op` for the actor. */
export async function authorizeRoom(
  db: Db,
  actor: Actor,
  roomId: string,
  op: RoomOp,
  targetPrincipalId?: string,
): Promise<RoomResource> {
  const resource = await loadRoomResource(db, actor, roomId, targetPrincipalId);
  check(actor, op, resource);
  return resource;
}

/** Loads a House and the actor's grant in it. `not_found` when absent or in another workspace. */
export async function loadHouseResource(
  db: Db,
  actor: Actor,
  houseId: string,
): Promise<HouseResource> {
  const row = await db
    .selectFrom('house as h')
    .leftJoin('house_grant as g', (j) =>
      j.onRef('g.house_id', '=', 'h.id').on('g.principal_id', '=', actor.principalId),
    )
    .select(['h.id', 'h.workspace_id', 'g.level as g_level', 'g.is_admin as g_admin'])
    .where('h.id', '=', houseId)
    .where('h.workspace_id', '=', actor.workspaceId)
    .executeTakeFirst();
  if (!row) throw notFound();
  return {
    kind: 'house',
    houseId,
    workspaceId: row.workspace_id,
    grant: toGrant(row.g_level, row.g_admin),
  };
}

/** Loads the House and checks `op` for the actor. */
export async function authorizeHouse(
  db: Db,
  actor: Actor,
  houseId: string,
  op: HouseOp,
): Promise<HouseResource> {
  const resource = await loadHouseResource(db, actor, houseId);
  check(actor, op, resource);
  return resource;
}
