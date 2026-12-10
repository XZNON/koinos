import type { DB, Tx } from '@koinos/db';
import type { Selectable } from 'kysely';
import { KoinosError } from '../errors.js';

export interface TargetRef {
  roomId?: string;
  taskId?: string;
}

export interface LockedTarget {
  kind: 'room' | 'task';
  id: string;
  /** The room the target lives in (the room itself for a room target). */
  roomId: string;
  name: string;
  /** The room lead or the task owner; null for a Home or a leadless room. */
  owner: string | null;
  /** `controller_principal_id` as stored (NULL means the owner). */
  storedController: string | null;
  controlGeneration: number;
  ownershipGeneration: number;
}

type TaskRow = Selectable<DB['task']>;

/**
 * Locks the target's rows in the one lock order, task then room (Q7), and returns them. The owner is
 * the room lead (room, private room, workroom) or the task owner; a Home has none (Q9).
 */
export async function lockTarget(
  tx: Tx,
  workspaceId: string,
  ref: TargetRef,
): Promise<LockedTarget> {
  let task: TaskRow | undefined;
  if (ref.taskId) {
    task = await tx
      .selectFrom('task')
      .selectAll()
      .where('id', '=', ref.taskId)
      .where('workspace_id', '=', workspaceId)
      .forUpdate()
      .executeTakeFirst();
    if (!task) throw new KoinosError('not_found', 'Not found');
  }
  const roomId = task?.room_id ?? ref.roomId;
  if (!roomId) throw new KoinosError('not_found', 'Not found');
  const room = await tx
    .selectFrom('room')
    .selectAll()
    .where('id', '=', roomId)
    .where('workspace_id', '=', workspaceId)
    .forUpdate()
    .executeTakeFirst();
  if (!room) throw new KoinosError('not_found', 'Not found');
  if (task) {
    return {
      kind: 'task',
      id: task.id,
      roomId: room.id,
      name: task.title,
      owner: task.owner_principal_id,
      storedController: task.controller_principal_id,
      controlGeneration: task.control_generation,
      ownershipGeneration: task.ownership_generation,
    };
  }
  return {
    kind: 'room',
    id: room.id,
    roomId: room.id,
    name: room.name,
    owner: room.kind === 'home' ? null : room.lead_principal_id,
    storedController: room.controller_principal_id,
    controlGeneration: room.control_generation,
    ownershipGeneration: room.ownership_generation,
  };
}

/** Sets the stored controller (NULL: the owner, Q1) and bumps `control_generation`. */
export async function setController(
  tx: Tx,
  target: LockedTarget,
  controller: string | null,
): Promise<number> {
  if (target.kind === 'task') {
    const row = await tx
      .updateTable('task')
      .set((eb) => ({
        controller_principal_id: controller,
        control_generation: eb('control_generation', '+', 1),
      }))
      .where('id', '=', target.id)
      .returning('control_generation')
      .executeTakeFirstOrThrow();
    return row.control_generation;
  }
  const row = await tx
    .updateTable('room')
    .set((eb) => ({
      controller_principal_id: controller,
      control_generation: eb('control_generation', '+', 1),
    }))
    .where('id', '=', target.id)
    .returning('control_generation')
    .executeTakeFirstOrThrow();
  return row.control_generation;
}
