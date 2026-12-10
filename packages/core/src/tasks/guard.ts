import type { DB, Db, Tx } from '@koinos/db';
import type { Selectable } from 'kysely';
import type { Actor } from '../authz/actor.js';
import { KoinosError } from '../errors.js';
import { effectiveController } from './rules.js';

export type TaskRow = Selectable<DB['task']>;

/** The task's current controller (ruling 2 on #24): `controller_principal_id ?? owner`. */
export function taskController(task: TaskRow): string | null {
  return effectiveController({
    controller: task.controller_principal_id,
    fallback: task.owner_principal_id,
  });
}

/** `403 forbidden` unless the actor is the task's current controller (06 Control generation). */
export function assertTaskController(actor: Actor, task: TaskRow): void {
  if (taskController(task) !== actor.principalId) {
    throw new KoinosError('forbidden', 'Only the current controller can do this');
  }
}

/**
 * 06 `POST /tasks/:id/stop`: the task's current controller or the task room's master (05 Attempt
 * `stop`). `403 forbidden` otherwise.
 */
export async function assertMayStop(db: Db | Tx, actor: Actor, task: TaskRow): Promise<void> {
  if (!(await mayStop(db, actor, task))) {
    throw new KoinosError('forbidden', 'Only the task controller or the room master can stop');
  }
}

/** The rule `assertMayStop` enforces, as a boolean (the viewer's `stop` flag asks the same rule). */
export async function mayStop(db: Db | Tx, actor: Actor, task: TaskRow): Promise<boolean> {
  if (taskController(task) === actor.principalId) return true;
  const room = await db
    .selectFrom('room')
    .select('master_agent_id')
    .where('id', '=', task.room_id)
    .executeTakeFirst();
  return room?.master_agent_id === actor.principalId;
}

export async function lockTask(tx: Tx, workspaceId: string, taskId: string): Promise<TaskRow> {
  const task = await tx
    .selectFrom('task')
    .selectAll()
    .where('id', '=', taskId)
    .where('workspace_id', '=', workspaceId)
    .forUpdate()
    .executeTakeFirst();
  if (!task) throw new KoinosError('not_found', 'Not found');
  return task;
}

/**
 * Locks the task row and requires `controlGeneration` to be its current value, else
 * `409 stale_generation` (INV-22). Returns the locked row.
 */
export async function lockTaskGeneration(
  tx: Tx,
  workspaceId: string,
  taskId: string,
  controlGeneration: number,
): Promise<TaskRow> {
  const task = await lockTask(tx, workspaceId, taskId);
  if (task.control_generation !== controlGeneration) {
    throw new KoinosError('stale_generation', 'The task control changed; reload and retry', {
      controlGeneration: task.control_generation,
    });
  }
  return task;
}

/** Owner or the room's lead (06: assign, edit). */
export async function isOwnerOrLead(db: Db | Tx, actor: Actor, task: TaskRow): Promise<boolean> {
  if (task.owner_principal_id === actor.principalId) return true;
  const room = await db
    .selectFrom('room')
    .select('lead_principal_id')
    .where('id', '=', task.room_id)
    .executeTakeFirst();
  return room?.lead_principal_id === actor.principalId;
}

export async function assertOwnerOrLead(db: Db | Tx, actor: Actor, task: TaskRow): Promise<void> {
  if (!(await isOwnerOrLead(db, actor, task))) {
    throw new KoinosError('forbidden', 'Only the task owner or the room lead can do this');
  }
}
