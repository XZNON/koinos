import type { Db, Tx } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { KoinosError } from '../errors.js';

const forbidden = (message: string): KoinosError => new KoinosError('forbidden', message);

/**
 * The room's current controller (orchestrator ruling 1): `controller_principal_id`, else the lead;
 * a Home's controller is its owner. A leadless room has none.
 */
export async function controllerOf(db: Db | Tx, roomId: string): Promise<string | null> {
  const room = await db
    .selectFrom('room')
    .select(['kind', 'owner_principal_id', 'controller_principal_id', 'lead_principal_id'])
    .where('id', '=', roomId)
    .executeTakeFirst();
  if (!room) return null;
  if (room.kind === 'home') return room.owner_principal_id;
  return room.controller_principal_id ?? room.lead_principal_id;
}

/** `403 forbidden` unless the actor is the room's current controller (06 Control generation). */
export async function assertController(db: Db | Tx, actor: Actor, roomId: string): Promise<void> {
  const controller = await controllerOf(db, roomId);
  if (controller === null || controller !== actor.principalId) {
    throw forbidden('Only the current controller can do this');
  }
}

/**
 * Locks the room row and requires `controlGeneration` to be its current value, else
 * `409 stale_generation`. The lock serializes G writes of one room with a control change (INV-22).
 */
export async function lockRoomGeneration(
  tx: Tx,
  workspaceId: string,
  roomId: string,
  controlGeneration: number,
): Promise<void> {
  const room = await tx
    .selectFrom('room')
    .select('control_generation')
    .where('id', '=', roomId)
    .where('workspace_id', '=', workspaceId)
    .forUpdate()
    .executeTakeFirst();
  if (!room) throw new KoinosError('not_found', 'Not found');
  if (room.control_generation !== controlGeneration) {
    throw new KoinosError('stale_generation', 'The room control changed; reload and retry', {
      controlGeneration: room.control_generation,
    });
  }
}

/** A real person: a `user` principal that is not simulated and not acting through a persona (INV-12). */
export async function isRealPerson(db: Db | Tx, actor: Actor): Promise<boolean> {
  if (actor.kind !== 'user' || actor.principalId !== actor.realPrincipalId) return false;
  const row = await db
    .selectFrom('principal')
    .select(['kind', 'simulated', 'status'])
    .where('id', '=', actor.principalId)
    .where('workspace_id', '=', actor.workspaceId)
    .executeTakeFirst();
  return row?.kind === 'user' && !row.simulated && row.status === 'active';
}

/** Whether the principal holds `publisher` in the room by an explicit row. */
export async function holdsPublisher(
  db: Db | Tx,
  workspaceId: string,
  roomId: string,
  principalId: string,
): Promise<boolean> {
  const row = await db
    .selectFrom('room_member')
    .select('roles')
    .where('workspace_id', '=', workspaceId)
    .where('room_id', '=', roomId)
    .where('principal_id', '=', principalId)
    .where('access', '=', 'direct')
    .executeTakeFirst();
  return row?.roles.includes('publisher') ?? false;
}

/** `403 forbidden` unless the actor is a real person holding `publisher` in the room (INV-12). */
export async function assertRealPublisher(
  db: Db | Tx,
  actor: Actor,
  roomId: string,
): Promise<void> {
  if (
    !(await isRealPerson(db, actor)) ||
    !(await holdsPublisher(db, actor.workspaceId, roomId, actor.principalId))
  ) {
    throw forbidden('Only a publisher can approve a send');
  }
}
