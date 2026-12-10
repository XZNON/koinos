import type { Db, Tx } from '@koinos/db';

/**
 * Whether a transfer waits in `pending_checkpoint` on the room (a room target) or the task (a task
 * target). This imports only `@koinos/db`, so `runs` and `tasks` can call it without a cycle. The
 * freeze (08 §1, #36 Q5) stops new reply runs in a room target and new attempts in the target; work
 * on an already-live attempt continues, or the transfer could never reach its checkpoint.
 */
export async function isFrozen(
  db: Db | Tx,
  target: { roomId?: string; taskId?: string },
): Promise<boolean> {
  if (!target.roomId && !target.taskId) return false;
  const row = await db
    .selectFrom('handoff')
    .select('id')
    .where('kind', '=', 'transfer')
    .where('state', '=', 'pending_checkpoint')
    .where((eb) =>
      eb.or([
        ...(target.roomId ? [eb('room_id', '=', target.roomId)] : []),
        ...(target.taskId ? [eb('task_id', '=', target.taskId)] : []),
      ]),
    )
    .limit(1)
    .executeTakeFirst();
  return row !== undefined;
}
