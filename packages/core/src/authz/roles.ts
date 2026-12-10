import type { RoomRole } from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import { sql } from 'kysely';

/**
 * Whether the principal holds `role` in the room by an explicit `direct` row, the same rule as
 * `holdsPublisher`. A full-grant House member has no row and therefore no role (D04).
 */
export async function hasRoomRole(
  db: Db | Tx,
  workspaceId: string,
  roomId: string,
  principalId: string,
  role: RoomRole,
): Promise<boolean> {
  const row = await db
    .selectFrom('room_member')
    .select('roles')
    .where('workspace_id', '=', workspaceId)
    .where('room_id', '=', roomId)
    .where('principal_id', '=', principalId)
    .where('access', '=', 'direct')
    .executeTakeFirst();
  return row?.roles.includes(role) ?? false;
}

/** Principals holding `role` in the room by a `direct` row, in a stable order. */
export async function roomRoleHolders(
  db: Db | Tx,
  workspaceId: string,
  roomId: string,
  role: RoomRole,
): Promise<string[]> {
  const rows = await db
    .selectFrom('room_member as m')
    .innerJoin('principal as p', 'p.id', 'm.principal_id')
    .select('m.principal_id')
    .where('m.workspace_id', '=', workspaceId)
    .where('m.room_id', '=', roomId)
    .where('m.access', '=', 'direct')
    .where('p.status', '=', 'active')
    .where(sql<boolean>`m.roles @> ARRAY[${role}]::text[]`)
    .orderBy('m.principal_id')
    .execute();
  return rows.map((r) => r.principal_id);
}

/** The workspace's `system` principal ("Koinos"), which places and clears system holds (ruling 6). */
export async function systemPrincipalId(db: Db | Tx, workspaceId: string): Promise<string> {
  const row = await db
    .selectFrom('principal')
    .select('id')
    .where('workspace_id', '=', workspaceId)
    .where('kind', '=', 'system')
    .executeTakeFirstOrThrow();
  return row.id;
}
