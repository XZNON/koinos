import type { Tx } from '@koinos/db';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { createAttemptRun } from '../runs/create.js';
import type { TaskRow } from './guard.js';

/** An external agent runs its own process: no internal attempt may ever be started for it (D23). */
export async function assigneeIsExternal(tx: Tx, task: TaskRow): Promise<boolean> {
  if (!task.assignee_principal_id) return false;
  const p = await tx
    .selectFrom('principal')
    .select('kind')
    .where('id', '=', task.assignee_principal_id)
    .executeTakeFirst();
  return p?.kind === 'external_agent';
}

/**
 * 05 Attempt `create (internal)`: attempt `current_attempt_no + 1` in `starting`, a `queued` run for
 * it and its `run.start` job, in the caller's transaction. `attempt_one_live_uq` guarantees one live
 * attempt per task (INV-18). S7 reuses this seam for restart. Returns the new attempt number.
 */
export async function startInternalAttempt(
  tx: Tx,
  task: TaskRow,
  actorId: string,
  options: { direction?: string } = {},
): Promise<number> {
  if (!task.assignee_principal_id) throw new Error('startInternalAttempt needs an assignee');
  if (await assigneeIsExternal(tx, task)) {
    throw new KoinosError('conflict', 'An external agent runs its own attempts');
  }
  const attemptNo = task.current_attempt_no + 1;
  // 05 Task `restart`: the previous attempt's checkpoint is copied; a direction goes to `notes` (07).
  const previous = await tx
    .selectFrom('attempt')
    .select('checkpoint')
    .where('task_id', '=', task.id)
    .where('attempt_no', '=', task.current_attempt_no)
    .executeTakeFirst();
  const checkpoint: Record<string, unknown> = { ...(previous?.checkpoint as object | undefined) };
  // `direction` is the person's words for this attempt only; `notes` is also where agents write, so a
  // copied checkpoint never keeps an earlier direction (it stays in `notes` if the agent did not replace it).
  delete checkpoint.direction;
  if (options.direction) {
    checkpoint.notes = options.direction;
    checkpoint.direction = options.direction;
  }
  await tx
    .insertInto('attempt')
    .values({
      task_id: task.id,
      attempt_no: attemptNo,
      workspace_id: task.workspace_id,
      executor_principal_id: task.assignee_principal_id,
      executor_kind: 'internal',
      checkpoint: JSON.stringify(checkpoint),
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

/**
 * The one check point for S8 (#36 Q5): while a handoff waits on this room or task, new attempts and
 * new reply runs in the target do not start; runs on an already-live attempt continue. S7 asks it
 * before an automatic restart; S8 fills it in. True until then.
 */
export async function canStartAttempt(
  tx: Tx,
  target: { kind: 'task' | 'room'; id: string },
): Promise<boolean> {
  for (const gate of START_GATES) if (!(await gate(tx, target))) return false;
  return true;
}

export type StartGate = (tx: Tx, target: { kind: 'task' | 'room'; id: string }) => Promise<boolean>;

/** Append-only registry (11, shared-file rules): S8 registers its pending-handoff gate here. */
export const START_GATES: StartGate[] = [];
