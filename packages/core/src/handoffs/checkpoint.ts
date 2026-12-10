import type { HandoffWaitingFor } from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';

/**
 * What still blocks a transfer (Q8): the live attempts of the target's tasks (a room target counts
 * tasks whose `room_id` is the room; reply runs do not count, their writes go stale through the
 * generation bump) and the actions `dispatching` in the target. Empty means safe to settle.
 */
export async function checkpointState(
  db: Db | Tx,
  target: { kind: 'room' | 'task'; id: string },
): Promise<HandoffWaitingFor> {
  const attempts = await db
    .selectFrom('attempt as a')
    .innerJoin('task as t', 't.id', 'a.task_id')
    .select(['a.task_id', 'a.attempt_no', 't.title'])
    .where('a.state', '<>', 'ended')
    .where(target.kind === 'task' ? 't.id' : 't.room_id', '=', target.id)
    .orderBy('a.task_id')
    .execute();
  const actions = await db
    .selectFrom('action')
    .select('id')
    .where('state', '=', 'dispatching')
    .where(target.kind === 'task' ? 'task_id' : 'room_id', '=', target.id)
    .orderBy('id')
    .execute();
  return {
    attempts: attempts.map((a) => ({ taskId: a.task_id, attemptNo: a.attempt_no, title: a.title })),
    dispatchingActionIds: actions.map((a) => a.id),
  };
}

export const isQuiet = (s: HandoffWaitingFor): boolean =>
  s.attempts.length === 0 && s.dispatchingActionIds.length === 0;
