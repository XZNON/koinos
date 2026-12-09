import type { RoomAccess } from '@koinos/contracts';
import { KoinosError } from '../errors.js';
import type { Actor } from './actor.js';

export type RoomOp = 'room.read' | 'room.post';

/** What `check` needs to know about a room, loaded by the caller with the actor's membership. */
export interface RoomResource {
  kind: 'room';
  roomId: string;
  workspaceId: string;
  /** The actor's `room_member` access, or null when the actor has no row. */
  membership: RoomAccess | null;
}

export type Resource = RoomResource;

const notFound = (): KoinosError => new KoinosError('not_found', 'Not found');

/**
 * Throws a `KoinosError` unless `actor` may perform `op` on `resource`.
 * A different workspace, or no membership, is `not_found` so a room's existence is not revealed.
 * `ask_only` members may not read (`not_found`) and may not post (`forbidden`, 06 chat rows).
 * House full-grant access arrives with S2.
 */
export function check(actor: Actor, op: RoomOp, resource: Resource): void {
  if (resource.workspaceId !== actor.workspaceId) throw notFound();
  if (resource.membership === 'direct') return;
  if (resource.membership === 'ask_only' && op === 'room.post') {
    throw new KoinosError('forbidden', 'You can ask agents in this room but not post');
  }
  throw notFound();
}
