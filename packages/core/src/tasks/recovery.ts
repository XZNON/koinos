import type { RunError } from '@koinos/contracts';
import type { Tx } from '@koinos/db';
import { sql } from 'kysely';
import { appendEvent } from '../feed/append.js';
import { assigneeIsExternal, canStartAttempt, startInternalAttempt } from './attempt-start.js';
import type { TaskRow } from './guard.js';
import { notifyTask, setStatus, type Who } from './lifecycle.js';

/** What a run's error does to its attempt (05 Run outcomes and the attempt). */
export type AttemptEffect = 'none' | 'fail' | 'retry_60s' | 'retry_next_day';

/**
 * The pure 05 table, exhaustive over `RunError`: a new value without a row fails typecheck (INV-20).
 * `none` leaves the attempt as it is; `fail` ends it `failed`; the two retries start a new run on the
 * same attempt later (08 §3).
 */
export function attemptEffectOf(error: RunError): AttemptEffect {
  switch (error) {
    case 'no_result':
    case 'nonzero_exit':
    case 'start_timeout':
    case 'context_overflow':
    case 'wall_clock':
    case 'budget':
    case 'stream_error':
    case 'worker_restart':
      return 'fail';
    case 'provider_unavailable':
      return 'retry_60s';
    case 'spend_ceiling_reached':
      return 'retry_next_day';
    case 'superseded':
    case 'kill_switch':
    case 'installation_revoked':
      return 'none';
    default: {
      const unreachable: never = error;
      return unreachable;
    }
  }
}

export type RecoveryDecision = 'restart' | 'escalate' | 'wait' | 'blocked';

/**
 * Q-12 and INV-20: a failed attempt restarts automatically once per task (`restart_count` counts
 * automatic restarts only, ruling 1 on #35), the second failure escalates; a person's Stop waits for
 * an explicit restart; an `unresolved` attempt blocks every restart (INV-19).
 */
export function recoveryDecision(
  restartCount: number,
  outcome: 'failed' | 'stopped' | 'unresolved',
): RecoveryDecision {
  if (outcome === 'unresolved') return 'blocked';
  if (outcome === 'stopped') return 'wait';
  return restartCount === 0 ? 'restart' : 'escalate';
}

/** True while the task has an attempt that is not `ended` (INV-19: restart and reassign need none). */
export async function hasLiveAttempt(tx: Tx, taskId: string): Promise<boolean> {
  const live = await tx
    .selectFrom('attempt')
    .select('attempt_no')
    .where('task_id', '=', taskId)
    .where('state', '<>', 'ended')
    .executeTakeFirst();
  return live !== undefined;
}

/**
 * An internal attempt just ended `failed` (05 Task, 08 §3 Recovery), in the ending transaction: the
 * task goes to `recovering` with a P1 to its owner; with `restart_count = 0` the same transaction
 * restarts through `startInternalAttempt` (checkpoint copied); otherwise it escalates with a
 * `task.escalated` event and a P1 to the owner (ruling 6 on #35). Returns the task row.
 */
export async function recoverAfterFailure(
  tx: Tx,
  task: TaskRow,
  attemptNo: number,
  who: Who,
): Promise<TaskRow> {
  const recovering = await setStatus(tx, task, 'recover', who, {
    reason: 'attempt_failed',
    payload: { attemptNo },
  });
  await notifyTask(
    tx,
    recovering,
    recovering.owner_principal_id,
    1,
    'task.recovering',
    `task:${task.id}:recovering:${attemptNo}`,
  );
  if (recoveryDecision(recovering.restart_count, 'failed') === 'restart') {
    // A gate that says no (a pending handoff, #36 Q5) leaves the task `recovering`, not escalated;
    // `resumeAutomaticRestart` starts the restart when the gate opens.
    return (await resumeAutomaticRestart(tx, recovering, who)) ? fresh(tx, task.id) : recovering;
  }
  return escalate(tx, recovering, attemptNo, who);
}

async function lastAttemptFailed(tx: Tx, task: TaskRow): Promise<boolean> {
  const a = await tx
    .selectFrom('attempt')
    .select('outcome')
    .where('task_id', '=', task.id)
    .where('attempt_no', '=', task.current_attempt_no)
    .executeTakeFirst();
  return a?.outcome === 'failed';
}

const fresh = (tx: Tx, id: string): Promise<TaskRow> =>
  tx.selectFrom('task').selectAll().where('id', '=', id).executeTakeFirstOrThrow();

/**
 * The automatic restart of a `recovering` task whose last attempt failed (`restart_count = 0`, no
 * live attempt) once `canStartAttempt` allows it. The caller is S8, when a pending handoff settles
 * and its start gate opens. The current attempt must have ended `failed`: a person's stop never
 * restarts automatically (INV-20). Returns false when it did not start.
 */
export async function resumeAutomaticRestart(
  tx: Tx,
  recovering: TaskRow,
  who: Who,
): Promise<boolean> {
  const attemptNo = recovering.current_attempt_no;
  if (
    recovering.status !== 'recovering' ||
    recovering.restart_count !== 0 ||
    !recovering.assignee_principal_id ||
    (await hasLiveAttempt(tx, recovering.id)) ||
    !(await lastAttemptFailed(tx, recovering)) ||
    (await assigneeIsExternal(tx, recovering)) ||
    !(await canStartAttempt(tx, { kind: 'task', id: recovering.id }))
  ) {
    return false;
  }
  const task = recovering;
  await tx
    .updateTable('task')
    .set({ restart_count: sql<number>`restart_count + 1` })
    .where('id', '=', task.id)
    .execute();
  await setStatus(tx, recovering, 'restart', who, {
    reason: 'automatic',
    payload: { attemptNo },
  });
  await startInternalAttempt(tx, await fresh(tx, task.id), who.principalId);
  return true;
}

async function escalate(
  tx: Tx,
  recovering: TaskRow,
  attemptNo: number,
  who: Who,
): Promise<TaskRow> {
  const task = recovering;
  await appendEvent(tx, {
    workspaceId: task.workspace_id,
    roomId: task.room_id,
    kind: 'task.escalated',
    subjectKind: 'task',
    subjectId: task.id,
    actorPrincipalId: who.principalId,
    realPrincipalId: who.realPrincipalId,
    payload: { taskId: task.id, attemptNo, restartCount: recovering.restart_count },
  });
  await notifyTask(
    tx,
    recovering,
    recovering.owner_principal_id,
    1,
    'task.escalated',
    `task:${task.id}:escalated:${attemptNo}`,
  );
  return recovering;
}
