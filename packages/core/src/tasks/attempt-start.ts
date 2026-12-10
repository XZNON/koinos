import type { Tx } from '@koinos/db';
import { appendEvent } from '../feed/append.js';
import { createAttemptRun } from '../runs/create.js';
import type { TaskRow } from './guard.js';

/**
 * 05 Attempt `create (internal)`: attempt `current_attempt_no + 1` in `starting`, a `queued` run for
 * it and its `run.start` job, in the caller's transaction. `attempt_one_live_uq` guarantees one live
 * attempt per task (INV-18). S7 reuses this seam for restart. Returns the new attempt number.
 */
export async function startInternalAttempt(
  tx: Tx,
  task: TaskRow,
  actorId: string,
): Promise<number> {
  if (!task.assignee_principal_id) throw new Error('startInternalAttempt needs an assignee');
  const attemptNo = task.current_attempt_no + 1;
  await tx
    .insertInto('attempt')
    .values({
      task_id: task.id,
      attempt_no: attemptNo,
      workspace_id: task.workspace_id,
      executor_principal_id: task.assignee_principal_id,
      executor_kind: 'internal',
    })
    .execute();
  await tx
    .updateTable('task')
    .set({ current_attempt_no: attemptNo })
    .where('id', '=', task.id)
    .execute();
  await appendEvent(tx, {
    workspaceId: task.workspace_id,
    roomId: task.room_id,
    kind: 'attempt.created',
    subjectKind: 'attempt',
    subjectId: task.id,
    actorPrincipalId: actorId,
    realPrincipalId: actorId,
    payload: { taskId: task.id, attemptNo, executorPrincipalId: task.assignee_principal_id },
  });
  await createAttemptRun(tx, { ...task, current_attempt_no: attemptNo }, attemptNo);
  return attemptNo;
}
