import type { DB, Tx } from '@koinos/db';
import type { Selectable } from 'kysely';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { recordAskAnswer } from '../releases/answer.js';
import { ATTEMPT_END_HOOKS, type AttemptEndEvent } from './attempt-end-hooks.js';
import { lockTask, type TaskRow } from './guard.js';
import { recoverAfterFailure } from './recovery.js';
import { hasOpenWork, notifyTask, setStatus, wakeDependents, type Who } from './lifecycle.js';

export interface AttemptReport {
  summary: string;
  outcome?: 'pass' | 'fail' | 'none';
  details?: string;
  evidenceRefs?: string[];
  citedDecisionRevisionIds?: string[];
  /** Kind `ask` (07): the answer that becomes a pending publication. */
  answer?: string;
  /** The reporting run, for the manifest's decision revisions an ask answer cites (ruling 4 on #45). */
  runId?: string;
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
  // A person never answers an ask (06): the report route stays `conflict` for kind `ask`.
  if (task.kind === 'ask' && attemptNo === null) {
    throw new KoinosError('conflict', 'An ask task is answered by its agent');
  }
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
  if (task.kind === 'ask') await recordAskAnswer(tx, task, who, report);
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
  if (!(await hasOpenWork(tx, task.id))) return;
  // The run's outcome does not end the attempt (05 Run outcomes, row 1): it stays live and the wake
  // starts a new run on it.
  const live = await tx
    .selectFrom('attempt')
    .select('attempt_no')
    .where('task_id', '=', task.id)
    .where('attempt_no', '=', task.current_attempt_no)
    .where('state', 'in', ['starting', 'running'])
    .executeTakeFirst();
  if (!live) return;
  const who = { principalId: run.agentPrincipalId, realPrincipalId: run.agentPrincipalId };
  await setStatus(tx, task, 'wait', who, {
    set: { waiting_kind: 'dependency', waiting_on_principal_id: null },
    reason: 'dependency',
    payload: { attemptNo: task.current_attempt_no },
  });
}

/**
 * 05 Task `report` (agent) and Attempt `running → ended(completed)`, in one transaction (INV-18):
 * only the task's current attempt, while `starting` or `running` and the task `active`, may close
 * it. A report from any other attempt is `fenced` (S7 stores such a late result as evidence).
 * Kind `ask` reports carry an `answer` (a pending publication, `recordAskAnswer`). The MCP `report` and S7's other outcomes call or extend this.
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
  if (task.kind === 'ask' && !input.report.answer) {
    throw new KoinosError('validation_failed', 'An ask is answered with `answer`');
  }
  const who = { principalId: input.agentPrincipalId, realPrincipalId: input.agentPrincipalId };
  return finishAttempt(tx, task, attempt, 'completed', { who, report: input.report });
}

export type AttemptRow = Selectable<DB['attempt']>;
export type AttemptOutcome = AttemptEndEvent['outcome'];

export interface FinishOptions {
  who: Who;
  /** Required for `completed`. */
  report?: AttemptReport;
  /** `exit:<code|signal> token_revoked_at:<ts>`, `no_process ...` or `worker_restart` (Q-03). */
  stopEvidence?: string;
  /** Why an external agent released the task (07 `release_task`); kept on `attempt.ended`. */
  reason?: string;
}

/**
 * The only way an attempt reaches `ended` (05 Attempt, INV-18, INV-23): sets `outcome`, `ended_at`
 * and, for `stopped`, `stop_confirmed_at` and `stop_evidence`; writes `attempt.ended`; runs
 * `ATTEMPT_END_HOOKS` once (before any restart, #36 Q6); then moves the task per 05:
 * `completed` records the report; `failed` recovers (restart once, then escalate); `stopped` waits
 * in `recovering`; `fenced` and `released` make the task `unassigned` with a P1 to the owner (the
 * S11 seam); `cancelled` leaves the task as the caller set it. A terminal task is never moved. An
 * attempt that already ended changes nothing. Returns the task as it is afterwards.
 */
export async function finishAttempt(
  tx: Tx,
  task: TaskRow,
  attempt: AttemptRow,
  outcome: AttemptOutcome,
  options: FinishOptions,
): Promise<TaskRow> {
  const now = new Date();
  const ended = await tx
    .updateTable('attempt')
    .set({
      state: 'ended',
      outcome,
      ended_at: now,
      ...(outcome === 'stopped' ? { stop_confirmed_at: now } : {}),
      ...(options.stopEvidence ? { stop_evidence: options.stopEvidence } : {}),
    })
    .where('task_id', '=', task.id)
    .where('attempt_no', '=', attempt.attempt_no)
    .where('state', '<>', 'ended')
    .returning('attempt_no')
    .executeTakeFirst();
  if (!ended) return task;
  const { who } = options;
  await appendEvent(tx, {
    workspaceId: task.workspace_id,
    roomId: task.room_id,
    kind: 'attempt.ended',
    subjectKind: 'attempt',
    subjectId: task.id,
    actorPrincipalId: who.principalId,
    realPrincipalId: who.realPrincipalId,
    payload: {
      taskId: task.id,
      attemptNo: attempt.attempt_no,
      outcome,
      ...(options.stopEvidence ? { stopEvidence: options.stopEvidence } : {}),
      ...(options.reason ? { reason: options.reason } : {}),
    },
  });
  for (const hook of ATTEMPT_END_HOOKS) {
    await hook(tx, {
      workspaceId: task.workspace_id,
      taskId: task.id,
      attemptNo: attempt.attempt_no,
      outcome,
    });
  }
  const open = task.status === 'active' || task.status === 'waiting';
  // S11 ruling 2: an external attempt never leaves the task `recovering` (no internal restart can
  // take it); any end other than a report or a cancel hands the task back to its owner.
  const external = attempt.executor_kind === 'external';
  const effective: AttemptOutcome =
    external && (outcome === 'failed' || outcome === 'stopped') ? 'released' : outcome;
  switch (effective) {
    case 'completed': {
      if (!options.report) throw new Error('A completed attempt needs its report');
      return recordReport(tx, task, who, options.report, attempt.attempt_no);
    }
    case 'failed':
      return open ? recoverAfterFailure(tx, task, attempt.attempt_no, who) : task;
    case 'stopped': {
      if (!open) return task;
      const recovering = await setStatus(tx, task, 'recover', who, {
        reason: 'stopped',
        payload: { attemptNo: attempt.attempt_no },
      });
      await notifyTask(
        tx,
        recovering,
        recovering.owner_principal_id,
        1,
        'task.stopped',
        `task:${task.id}:stopped:${attempt.attempt_no}`,
      );
      return recovering;
    }
    case 'fenced':
    case 'released': {
      if (!open) return task;
      const next = await setStatus(tx, task, 'release', who, {
        reason: effective,
        payload: { attemptNo: attempt.attempt_no },
        set: { assignee_principal_id: null },
      });
      await notifyTask(
        tx,
        next,
        next.owner_principal_id,
        1,
        `task.${effective}`,
        `task:${task.id}:${effective}:${attempt.attempt_no}`,
      );
      return next;
    }
    case 'cancelled':
      return task;
  }
}
