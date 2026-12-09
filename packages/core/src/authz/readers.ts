import type { RoomAccess, RoomRole } from '@koinos/contracts';
import { RoomRole as RoomRoleSchema } from '@koinos/contracts';
import type { Db } from '@koinos/db';
import { decideRoomAccess, type RoomFacts } from './access.js';
import { loadRoomFacts } from './load.js';

export interface RoomAccessOf {
  access: RoomAccess | null;
  roles: RoomRole[];
  via: 'member' | 'house' | null;
}

/**
 * The decision `check(room.read, ...)` makes, for any principal and not only the actor
 * (INV-06 "what the owner may read"). A missing room, another workspace or an inactive principal
 * gives `{access: null}`.
 */
export async function roomAccessOf(
  db: Db,
  workspaceId: string,
  principalId: string,
  roomId: string,
): Promise<RoomAccessOf> {
  const loaded = await loadRoomFacts(db, workspaceId, principalId, roomId);
  if (!loaded) return { access: null, roles: [], via: null };
  const decision = decideRoomAccess(loaded.facts);
  if (!decision.access) return { access: null, roles: [], via: null };
  const member = await db
    .selectFrom('room_member')
    .select('roles')
    .where('room_id', '=', roomId)
    .where('workspace_id', '=', workspaceId)
    .where('principal_id', '=', principalId)
    .executeTakeFirst();
  return {
    access: decision.access,
    roles: (member?.roles ?? []).map((r) => RoomRoleSchema.parse(r)),
    via: decision.via,
  };
}

/**
 * Principals with `direct` read access to the room, including full-grant expansion for `room` and
 * `workroom` (INV-03). The audience of INV-05 comes from here; callers never compute readers
 * themselves. Candidates are loaded in SQL and decided by the same pure function `check` uses.
 */
export async function listRoomReaders(
  db: Db,
  workspaceId: string,
  roomId: string,
): Promise<string[]> {
  const room = await db
    .selectFrom('room')
    .select(['id', 'workspace_id', 'house_id', 'kind', 'owner_principal_id', 'lead_principal_id'])
    .where('id', '=', roomId)
    .where('workspace_id', '=', workspaceId)
    .executeTakeFirst();
  if (!room) return [];

  const candidates = await db
    .selectFrom('principal as p')
    .leftJoin('room_member as m', (j) =>
      j.onRef('m.principal_id', '=', 'p.id').on('m.room_id', '=', roomId),
    )
    .leftJoin('house_grant as g', (j) =>
      j.onRef('g.principal_id', '=', 'p.id').on('g.house_id', '=', room.house_id),
    )
    .select([
      'p.id',
      'p.acts_for_principal_id',
      'm.access as m_access',
      'g.level as g_level',
      'g.is_admin as g_admin',
    ])
    .where('p.workspace_id', '=', workspaceId)
    .where('p.status', '=', 'active')
    .where((eb) => eb.or([eb('m.principal_id', 'is not', null), eb('g.level', '=', 'full')]))
    .execute();

  const readers: string[] = [];
  for (const c of candidates) {
    const facts: RoomFacts = {
      kind: 'room',
      workspaceId,
      principalWorkspaceId: workspaceId,
      principalId: c.id,
      principalActsFor: c.acts_for_principal_id,
      roomKind: room.kind as RoomFacts['roomKind'],
      ownerPrincipalId: room.owner_principal_id,
      leadPrincipalId: room.lead_principal_id,
      membership: c.m_access as RoomAccess | null,
      grant: c.g_level
        ? { level: c.g_level as 'full' | 'explicit', isAdmin: c.g_admin ?? false }
        : null,
    };
    if (decideRoomAccess(facts).access === 'direct') readers.push(c.id);
  }
  return readers;
}
