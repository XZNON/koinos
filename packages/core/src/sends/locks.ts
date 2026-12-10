import type { Tx } from '@koinos/db';
import { KoinosError } from '../errors.js';
import type { ActionRow } from './dto.js';

/** Locks the room row (`FOR UPDATE`): the second step of the lock order (04 Conventions). */
export async function lockRoom(tx: Tx, roomId: string): Promise<void> {
  await tx.selectFrom('room').select('id').where('id', '=', roomId).forUpdate().execute();
}

/** Locks several rooms in sorted ID order, the one order for any path that needs more than one room (04 Lock order). */
export async function lockRooms(tx: Tx, roomIds: readonly string[]): Promise<void> {
  for (const id of [...new Set(roomIds)].sort()) await lockRoom(tx, id);
}

/** The room of an action by an unlocked read, or undefined. */
export async function actionRoomId(
  tx: Tx,
  actionId: string,
  workspaceId?: string,
): Promise<string | undefined> {
  let q = tx.selectFrom('action').select('room_id').where('id', '=', actionId);
  if (workspaceId) q = q.where('workspace_id', '=', workspaceId);
  return (await q.executeTakeFirst())?.room_id;
}

/**
 * Locks an action for writing in the one order every path uses (task, room, decision, action,
 * approval): the action's room first, then the action `FOR UPDATE`. `appendEvent` takes the room
 * lock too, so locking the action first would invert the order. Returns undefined when absent.
 */
export async function lockActionForWrite(
  tx: Tx,
  actionId: string,
  workspaceId?: string,
): Promise<ActionRow | undefined> {
  let q = tx.selectFrom('action').select(['room_id', 'task_id']).where('id', '=', actionId);
  if (workspaceId) q = q.where('workspace_id', '=', workspaceId);
  const found = await q.executeTakeFirst();
  if (!found) return undefined;
  // Task first (04 Lock order): a transfer of the task or its room settles from a send outcome.
  if (found.task_id) {
    await tx.selectFrom('task').select('id').where('id', '=', found.task_id).forUpdate().execute();
  }
  await lockRoom(tx, found.room_id);
  return tx
    .selectFrom('action')
    .selectAll()
    .where('id', '=', actionId)
    .forUpdate()
    .executeTakeFirst();
}

/** As `lockActionForWrite`, but `not_found` when the action is absent. */
export async function lockActionOrThrow(
  tx: Tx,
  actionId: string,
  workspaceId?: string,
): Promise<ActionRow> {
  const row = await lockActionForWrite(tx, actionId, workspaceId);
  if (!row) throw new KoinosError('not_found', 'Not found');
  return row;
}
