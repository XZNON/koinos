import type { Db, Tx } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { KoinosError } from '../errors.js';
import { authorizeRoom } from '../places/rooms.js';

const notFound = (): KoinosError => new KoinosError('not_found', 'Not found');

/** The room of an action in the actor's workspace; `not_found` when absent or elsewhere (INV-02). */
export async function loadActionRoom(db: Db | Tx, actor: Actor, actionId: string): Promise<string> {
  const row = await db
    .selectFrom('action')
    .select('room_id')
    .where('id', '=', actionId)
    .where('workspace_id', '=', actor.workspaceId)
    .executeTakeFirst();
  if (!row) throw notFound();
  return row.room_id;
}

/** The room of an artifact in the actor's workspace; `not_found` when absent or elsewhere. */
export async function loadArtifactRoom(
  db: Db | Tx,
  actor: Actor,
  artifactId: string,
): Promise<string> {
  const row = await db
    .selectFrom('artifact')
    .select('room_id')
    .where('id', '=', artifactId)
    .where('workspace_id', '=', actor.workspaceId)
    .executeTakeFirst();
  if (!row) throw notFound();
  return row.room_id;
}

/**
 * Artifacts and actions need `direct` `room.read`, so an `ask_only` member or a stranger gets
 * `not_found` (INV-02, INV-04). Returns the room ID.
 */
export async function authorizeAction(db: Db, actor: Actor, actionId: string): Promise<string> {
  const roomId = await loadActionRoom(db, actor, actionId);
  await authorizeRoom(db, actor, roomId, 'room.read');
  return roomId;
}

export async function authorizeArtifact(db: Db, actor: Actor, artifactId: string): Promise<string> {
  const roomId = await loadArtifactRoom(db, actor, artifactId);
  await authorizeRoom(db, actor, roomId, 'room.read');
  return roomId;
}
