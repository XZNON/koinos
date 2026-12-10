import type { Tx } from '@koinos/db';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { ATTEMPT_END_HOOKS } from './attempt-end-hooks.js';
import { lockTask, type TaskRow } from './guard.js';
import {
  notifyTask,
  openChildCount,
  openDependencyCount,
  setStatus,
  wakeDependents,
  type Who,
} from './lifecycle.js';

export interface AttemptReport {
  summary: string;
  outcome?: 'pass' | 'fail' | 'none';
  details?: string;
  evidenceRefs?: string[];
  citedDecisionRevisionIds?: string[];
}

/**
 * The part of 05 Task `report` shared by an agent over MCP and a person over HTTP: the task goes to
 * `review`, or to `done` when it has no reviewer and `completion_requires` is `{work}`; the result
 * event is written in `output_room_id`, labelled with the reporter (10 §3), and the P2 goes to the
 * reviewer (else the owner). `attemptNo` is null for a person's report (no attempt).
 */
export async function recordReport(
  tx: Tx,
  task: TaskRow,
  who: Who,
  report: AttemptReport,
  attemptNo: number | null,
): Promise<TaskRow> {
  if (task.kind === 'ask') throw new KoinosError('conflict', 'An ask task is answered by S10');
  const direct =
    task.reviewer_principal_id === null &&
    task.completion_requires.length === 1 &&
    task.completion_requires[0] === 'work';
  const result = {
    summary: report.summary,
    details: report.details ?? null,
    evidenceRefs: report.evidenceRefs ?? [],
    citedDecisionRevisionIds: report.citedDecisionRevisionIds ?? [],
  };
  const outcome = report.outcome ?? 'none';
  const next = await setStatus(tx, task, direct ? 'report_done' : 'report_review', who, {
    payload: { attemptNo },
  });
  const done = await tx
    .updateTable('task')
    .set({ result: JSON.stringify(result), outcome })
    .where('id', '=', task.id)
    .returningAll()
    .executeTakeFirstOrThrow();
  await appendEvent(tx, {
    workspaceId: task.workspace_id,
    roomId: task.output_room_id,
    kind: 'task.reported',
    subjectKind: 'task',
    subjectId: task.id,
    actorPrincipalId: who.principalId,
    realPrincipalId: who.realPrincipalId,
    payload: { taskId: task.id, attemptNo, title: task.title, outcome, ...result },
  });
  const notify =
    next.status === 'review'
      ? (task.reviewer_principal_id ?? task.owner_principal_id)
      : task.owner_principal_id;
  await notifyTask(
    tx,
    task,
    notify,
    2,
    'task.reported',
    `task:${task.id}:reported:${attemptNo ?? `v${task.version}`}`,
  );
  if (next.status === 'done') await wakeDependents(tx, task.id, who);
  return done;
}

/**
 * 05 Run outcomes, row 1 (ruling 7c): an attempt run ended `completed` while its attempt is still
 * current and its task `active` with an open child or dependency ends the attempt `completed` and
 * moves the task to `waiting(dependency)`, in the run's transaction. A finished child or dependency
 * wakes it with a new attempt. With nothing open, or after a report, it changes nothing.
 */
export async function parkOnOpenWork(
  tx: Tx,
  run: { workspaceId: string; taskId: string; attemptNo: number | null; agentPrincipalId: string },
): Promise<void> {
  const task = await lockTask(tx, run.workspaceId, run.taskId);
  if (task.status !== 'active' || task.current_attempt_no !== run.attemptNo) return;
  if ((await openDependencyCount(tx, task.id)) + (await openChildCount(tx, task.id)) === 0) return;
  const ended = await tx
    .updateTable('attempt')
    .set({ state: 'ended', outcome: 'completed', ended_at: new Date() })
    .where('task_id', '=', task.id)
    .where('attempt_no', '=', task.current_attempt_no)
    .where('state', 'in', ['starting', 'running'])
    .returning('attempt_no')
    .execute();
  if (ended.length === 0) return;
  const who = { principalId: run.agentPrincipalId, realPrincipalId: run.agentPrincipalId };
  await setStatus(tx, task, 'wait', who, {
    set: { waiting_kind: 'dependency', waiting_on_principal_id: null },
    reason: 'dependency',
    payload: { attemptNo: task.current_attempt_no },
  });
  for (const hook of ATTEMPT_END_HOOKS) {
    await hook(tx, {
      workspaceId: task.workspace_id,
      taskId: task.id,
      attemptNo: task.current_attempt_no,
      outcome: 'completed',
    });
  }
}

/**
 * 05 Task `report` (agent) and Attempt `running → ended(completed)`, in one transaction (INV-18):
 * only the task's current attempt, while `starting` or `running` and the task `active`, may close
 * it. A report from any other attempt is `fenced` (S7 stores such a late result as evidence).
 * Kind `ask` reports belong to S10. The MCP `report` and S7's other outcomes call or extend this.
 */
export async function endAttemptCompleted(
  tx: Tx,
  input: {
    workspaceId: string;
    taskId: string;
    attemptNo: number;
    agentPrincipalId: string;
    report: AttemptReport;
  },
): Promise<TaskRow> {
  const task = await lockTask(tx, input.workspaceId, input.taskId);
  const attempt = await tx
    .selectFrom('attempt')
    .selectAll()
    .where('task_id', '=', task.id)
    .where('attempt_no', '=', input.attemptNo)
    .forUpdate()
    .executeTakeFirst();
  if (attempt && attempt.attempt_no === task.current_attempt_no && task.status === 'waiting') {
    throw new KoinosError('conflict', 'The task is waiting; it cannot be reported', {
      status: task.status,
    });
  }
  if (
    !attempt ||
    attempt.attempt_no !== task.current_attempt_no ||
    !['starting', 'running'].includes(attempt.state) ||
    task.status !== 'active'
  ) {
    throw new KoinosError('fenced', 'This attempt is no longer the current one');
  }
  if (task.kind === 'ask') throw new KoinosError('conflict', 'An ask task is answered by S10');
  await tx
    .updateTable('attempt')
    .set({ state: 'ended', outcome: 'completed', ended_at: new Date() })
    .where('task_id', '=', task.id)
    .where('attempt_no', '=', attempt.attempt_no)
    .execute();
  const who = { principalId: input.agentPrincipalId, realPrincipalId: input.agentPrincipalId };
  const done = await recordReport(tx, task, who, input.report, attempt.attempt_no);
  for (const hook of ATTEMPT_END_HOOKS) {
    await hook(tx, {
      workspaceId: task.workspace_id,
      taskId: task.id,
      attemptNo: attempt.attempt_no,
      outcome: 'completed',
    });
  }
  return done;
}
