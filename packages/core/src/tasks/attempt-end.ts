import type { Tx } from '@koinos/db';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { ATTEMPT_END_HOOKS } from './attempt-end-hooks.js';
import { lockTask, type TaskRow } from './guard.js';
import { notifyTask, setStatus, wakeDependents } from './lifecycle.js';

export interface AttemptReport {
  summary: string;
  outcome?: 'pass' | 'fail';
  details?: string;
  evidenceRefs?: string[];
  citedDecisionRevisionIds?: string[];
}

/**
 * 05 Task `report` (agent) and Attempt `running → ended(completed)`, in one transaction (INV-18):
 * only the task's current attempt, while `starting` or `running` and the task `active`, may close
 * it. A report from any other attempt is `fenced` (S7 stores such a late result as evidence).
 * The task goes to `review`, or to `done` when it has no reviewer and `completion_requires` is
 * `{work}`; the result event is written in `output_room_id`. Kind `ask` reports belong to S10.
 * S5b's MCP `report` and S7's other outcomes call or extend this.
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
  if (
    !attempt ||
    attempt.attempt_no !== task.current_attempt_no ||
    !['starting', 'running'].includes(attempt.state)
  ) {
    throw new KoinosError('fenced', 'This attempt is no longer the current one');
  }
  if (task.kind === 'ask') throw new KoinosError('conflict', 'An ask task is answered by S10');
  const who = { principalId: input.agentPrincipalId, realPrincipalId: input.agentPrincipalId };
  await tx
    .updateTable('attempt')
    .set({ state: 'ended', outcome: 'completed', ended_at: new Date() })
    .where('task_id', '=', task.id)
    .where('attempt_no', '=', attempt.attempt_no)
    .execute();
  const direct =
    task.reviewer_principal_id === null &&
    task.completion_requires.length === 1 &&
    task.completion_requires[0] === 'work';
  const result = {
    summary: input.report.summary,
    details: input.report.details ?? null,
    evidenceRefs: input.report.evidenceRefs ?? [],
    citedDecisionRevisionIds: input.report.citedDecisionRevisionIds ?? [],
  };
  const next = await setStatus(tx, task, direct ? 'report_done' : 'report_review', who, {
    payload: { attemptNo: attempt.attempt_no },
  });
  const done = await tx
    .updateTable('task')
    .set({ result: JSON.stringify(result), outcome: input.report.outcome ?? 'none' })
    .where('id', '=', task.id)
    .returningAll()
    .executeTakeFirstOrThrow();
  await appendEvent(tx, {
    workspaceId: task.workspace_id,
    roomId: task.output_room_id,
    kind: 'task.reported',
    subjectKind: 'task',
    subjectId: task.id,
    actorPrincipalId: input.agentPrincipalId,
    realPrincipalId: input.agentPrincipalId,
    payload: {
      taskId: task.id,
      attemptNo: attempt.attempt_no,
      title: task.title,
      outcome: input.report.outcome ?? 'none',
      ...result,
    },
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
    `task:${task.id}:reported:${attempt.attempt_no}`,
  );
  if (next.status === 'done') await wakeDependents(tx, task.id, who);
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
