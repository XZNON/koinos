import type { Db } from '@koinos/db';
import { listRoomReaders } from './readers.js';

/** The I-1 predicate (03): who may read a room, and whether all of an audience may. */

/** Principals who can read `roomId` now, plus nobody else. Empty for an unknown room. */
export async function roomReaders(
  db: Db,
  roomIds: readonly string[],
): Promise<Map<string, Set<string>>> {
  const readers = new Map<string, Set<string>>();
  if (roomIds.length === 0) return readers;
  const ids = [...new Set(roomIds)];
  for (const id of ids) readers.set(id, new Set());
  const rooms = await db
    .selectFrom('room')
    .select(['id', 'workspace_id'])
    .where('id', 'in', ids)
    .execute();
  // INV-03 rules live in S2a's `listRoomReaders` (members, full House grants, Home owner and agents).
  for (const r of rooms) {
    for (const p of await listRoomReaders(db, r.workspace_id, r.id)) readers.get(r.id)?.add(p);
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

/**
 * The readers of a House's house-scope decisions (04: readable by every House member): principals
 * holding a grant on the House (full or explicit), and the agents that are members of its rooms (an
 * agent holds no grant, yet works in the House, and a run's audience includes it).
 */
export async function houseGrantHolders(db: Db, houseId: string): Promise<Set<string>> {
  const rows = await db
    .selectFrom('house_grant')
    .select('principal_id')
    .where('house_id', '=', houseId)
    .execute();
  const agents = await db
    .selectFrom('room_member as m')
    .innerJoin('room as r', 'r.id', 'm.room_id')
    .innerJoin('principal as p', 'p.id', 'm.principal_id')
    .select('m.principal_id')
    .where('r.house_id', '=', houseId)
    .where('p.kind', '=', 'agent')
    .execute();
  return new Set([...rows, ...agents].map((r) => r.principal_id));
}
