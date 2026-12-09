import type { Db } from '@koinos/db';

/**
 * The I-1 predicate (03): who may read a room, and whether all of an audience may.
 * S0's rules: a `room_member` `direct` row, plus a Home's owner and the owner's agents.
 * S2 extends this file for full-grant House members.
 */

/** Principals who can read `roomId` now, plus nobody else. Empty for an unknown room. */
export async function roomReaders(
  db: Db,
  roomIds: readonly string[],
): Promise<Map<string, Set<string>>> {
  const readers = new Map<string, Set<string>>();
  if (roomIds.length === 0) return readers;
  const ids = [...new Set(roomIds)];
  for (const id of ids) readers.set(id, new Set());
  const members = await db
    .selectFrom('room_member')
    .select(['room_id', 'principal_id'])
    .where('room_id', 'in', ids)
    .where('access', '=', 'direct')
    .execute();
  for (const m of members) readers.get(m.room_id)?.add(m.principal_id);
  const homes = await db
    .selectFrom('room')
    .select(['id', 'owner_principal_id'])
    .where('id', 'in', ids)
    .where('kind', '=', 'home')
    .execute();
  for (const h of homes) {
    if (!h.owner_principal_id) continue;
    const set = readers.get(h.id);
    set?.add(h.owner_principal_id);
    const agents = await db
      .selectFrom('principal')
      .select('id')
      .where('acts_for_principal_id', '=', h.owner_principal_id)
      .where('kind', '=', 'agent')
      .execute();
    for (const a of agents) set?.add(a.id);
  }
  return readers;
}

/** Every principal who can read the audience room at compile time (the manifest's audience). */
export async function audiencePrincipals(db: Db, roomId: string): Promise<string[]> {
  const readers = await roomReaders(db, [roomId]);
  return [...(readers.get(roomId) ?? [])].sort();
}

/** True when every one of `principalIds` may read a source that lives in `source.roomId`. */
export async function allMayRead(
  db: Db,
  principalIds: readonly string[],
  source: { roomId: string },
): Promise<boolean> {
  const readers = (await roomReaders(db, [source.roomId])).get(source.roomId) ?? new Set();
  return principalIds.every((p) => readers.has(p));
}

/** Principals holding a grant on a House (full or explicit): the readers of its house-scope decisions. */
export async function houseGrantHolders(db: Db, houseId: string): Promise<Set<string>> {
  const rows = await db
    .selectFrom('house_grant')
    .select('principal_id')
    .where('house_id', '=', houseId)
    .execute();
  return new Set(rows.map((r) => r.principal_id));
}
