import type { RunError } from '@koinos/contracts';
import { enqueue, withTx, type DB, type Db, type Tx } from '@koinos/db';
import { sql, type Selectable } from 'kysely';
import { emitReplyRequestEvent, refreshQueuedPositions } from '../chat/reply-requests.js';
import { appendEvent } from '../feed/append.js';
import { finishAttempt, parkOnOpenWork } from '../tasks/attempt-end.js';
import { lockTask } from '../tasks/guard.js';
import { writeLateResult } from '../tasks/late-result.js';
import { hasOpenWork, notifyTask } from '../tasks/lifecycle.js';
import { lockRooms } from '../sends/locks.js';
import { attemptEffectOf } from '../tasks/recovery.js';
import { createAttemptRun, startNextForAttempt, startNextForPair } from './create.js';

export interface EndRunInput {
  runId: string;
  outcome: 'completed' | 'failed' | 'stopped';
  /** Required for `failed`. */
  error?: RunError;
  /** `stopped`: how the stop was confirmed (`exit:<code|signal> token_revoked_at:<ts>`, Q-03). */
  stopEvidence?: string;
  /** The observed process exit; with no `stopEvidence` it becomes `exit:<signal|code> token_revoked_at:<ts>`. */
  exit?: { code: number | null; signal: string | null };
  /** The supervisor's in-memory tail of the run's last assistant text (ruling 16 on #35). */
  lateTail?: string;
  /**
   * A failed run of a reply request: put the request back to `queued` and start it again at this time
   * (a daily ceiling resumes the next UTC day, DN-12) instead of failing it.
   */
  requeueAt?: Date;
}

/** The next UTC day at 00:05 (08 §5). */
export function nextUtcResume(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 5));
}

const LIVE = ['queued', 'starting', 'running', 'paused_provider'];

/**
 * True when this run called `request_input` (its `wait` event names the run). The person may have
 * replied before the run exited, so the task is already `active` again; the run still completed.
 */
async function askedForInput(tx: Tx, taskId: string, runId: string): Promise<boolean> {
  const found = await tx
    .selectFrom('event')
    .select('id')
    .where('kind', '=', 'task.status_changed')
    .where('subject_id', '=', taskId)
    .where(sql<boolean>`payload @> ${JSON.stringify({ event: 'wait', runId })}::jsonb`)
    .limit(1)
    .executeTakeFirst();
  return found !== undefined;
}

/**
 * Ends a run (08 §3 step 6) in the caller's transaction. The token is revoked in the same
 * transaction (INV-30). A `completed` run settles its request `answered` when the run posted at least
 * one reply, else `declined`; `failed` and `stopped` settle it `failed`. The next queued request of
 * the pair then gets its run and job. Ending a run that already ended changes nothing.
 */
export async function endRunInTx(tx: Tx, input: EndRunInput): Promise<boolean> {
  const run = await tx
    .selectFrom('run')
    .selectAll()
    .where('id', '=', input.runId)
    .forUpdate()
    .executeTakeFirst();
  if (!run || !LIVE.includes(run.state)) return false;
  const now = new Date();
  let outcome = input.outcome;
  let error = input.error;
  const attemptTask =
    run.task_id && run.attempt_no !== null
      ? await lockTask(tx, run.workspace_id, run.task_id)
      : undefined;
  const attempt = attemptTask
    ? await tx
        .selectFrom('attempt')
        .selectAll()
        .where('task_id', '=', attemptTask.id)
        .where('attempt_no', '=', run.attempt_no ?? -1)
        .forUpdate()
        .executeTakeFirst()
    : undefined;
  // 08 §3 step 6: exit 0 of an attempt run that reported, asked for input or left open work is
  // `completed`; exit 0 with none of those is `failed(no_result)`.
  if (
    outcome === 'completed' &&
    attemptTask &&
    attempt &&
    attemptTask.status === 'active' &&
    attempt.attempt_no === attemptTask.current_attempt_no &&
    (attempt.state === 'starting' || attempt.state === 'running') &&
    !(await hasOpenWork(tx, attemptTask.id)) &&
    !(await askedForInput(tx, attemptTask.id, run.id))
  ) {
    outcome = 'failed';
    error = 'no_result';
  }
  // A person's stop in flight wins over whatever the exit looked like (exit 0 included): the run
  // and its attempt end `stopped`, except a worker restart, which keeps its own run error.
  if (
    attempt &&
    run.token_hash !== null &&
    (attempt.state === 'stopping' || attempt.state === 'unresolved') &&
    outcome !== 'stopped' &&
    !(outcome === 'failed' && error === 'worker_restart')
  ) {
    outcome = 'stopped';
    error = undefined;
  }
  await tx
    .updateTable('run')
    .set({
      state: outcome,
      error: outcome === 'completed' ? null : (error ?? null),
      token_revoked_at: run.token_revoked_at ?? now,
      ended_at: now,
    })
    .where('id', '=', run.id)
    .execute();
  await appendEvent(tx, {
    workspaceId: run.workspace_id,
    roomId: run.room_id,
    kind: `run.${outcome}`,
    subjectKind: 'run',
    subjectId: run.id,
    actorPrincipalId: run.agent_principal_id,
    realPrincipalId: run.agent_principal_id,
    payload: { runId: run.id, error: error ?? null },
  });
  if (attemptTask && attempt && run.attempt_no !== null) {
    await applyAttemptEffect(tx, run, attemptTask, attempt, outcome, error, input, now);
  }
  if (!run.reply_request_id) return true;
  let state: 'answered' | 'declined' | 'failed' | 'queued' = 'failed';
  let declineReason: string | null = null;
  if (input.outcome === 'failed' && input.requeueAt) state = 'queued';
  if (input.outcome === 'completed') {
    const reply = await tx
      .selectFrom('message')
      .select('id')
      .where('run_id', '=', run.id)
      .limit(1)
      .executeTakeFirst();
    state = reply ? 'answered' : 'declined';
    if (!reply) declineReason = 'The agent finished without a reply.';
  }
  const request = await tx
    .updateTable('reply_request')
    .set({
      state,
      decline_reason: declineReason,
      resume_at: state === 'queued' ? (input.requeueAt ?? null) : null,
    })
    .where('id', '=', run.reply_request_id)
    .where('state', 'in', ['queued', 'running'])
    .returningAll()
    .executeTakeFirst();
  if (request && state === 'queued' && input.requeueAt) {
    await enqueue(tx, {
      lane: 'worker',
      kind: 'reply_request.resume',
      workspaceId: request.workspace_id,
      payload: { replyRequestId: request.id },
      dedupeKey: `reply_request.resume:${request.id}:${input.requeueAt.toISOString()}`,
      runAt: input.requeueAt,
    });
  }
  if (request) {
    await emitReplyRequestEvent(tx, request, run.agent_principal_id, run.agent_principal_id);
    await startNextForPair(tx, request.room_id, request.agent_principal_id);
    // A run that never started took its request out of the queue (superseded), or a request put back behind others: positions change.
    if ((run.state === 'queued' && state !== 'queued') || (state === 'queued' && input.requeueAt)) {
      await refreshQueuedPositions(tx, request.room_id, request.agent_principal_id);
    }
  }
  return true;
}

export function endRun(db: Db, input: EndRunInput): Promise<boolean> {
  return withTx(db, (tx) => endRunInTx(tx, input));
}

/**
 * Fails every queued run of a workspace and its reply requests with `reason` (the kill switch,
 * S4). Queued runs hold no token. Returns the number of runs ended.
 */
export async function cancelQueuedRuns(
  tx: Tx,
  workspaceId: string,
  reason: RunError,
): Promise<number> {
  // Lock order (04): read the queued runs unlocked, lock their tasks (sorted), then their rooms
  // (sorted), then the runs, so `endRunInTx` finds every task and room already held.
  const peek = await tx
    .selectFrom('run')
    .select(['task_id', 'room_id'])
    .where('workspace_id', '=', workspaceId)
    .where('state', '=', 'queued')
    .execute();
  const taskIds = [...new Set(peek.flatMap((r) => (r.task_id ? [r.task_id] : [])))].sort();
  if (taskIds.length) {
    await tx
      .selectFrom('task')
      .select('id')
      .where('id', 'in', taskIds)
      .orderBy('id')
      .forUpdate()
      .execute();
  }
  await lockRooms(
    tx,
    peek.map((r) => r.room_id),
  );
  const runs = await tx
    .selectFrom('run')
    .select('id')
    .where('workspace_id', '=', workspaceId)
    .where('state', '=', 'queued')
    .orderBy('id')
    .forUpdate()
    .execute();
  for (const r of runs) await endRunInTx(tx, { runId: r.id, outcome: 'failed', error: reason });
  return runs.length;
}

type RunRow = Selectable<DB['run']>;

/**
 * 05 Run outcomes and the attempt, applied in the run's transaction (INV-20): `completed` may park
 * the task on open work; `stopped` ends the attempt `stopped`; a failure ends it `failed` (restart
 * once, then escalate), or ends it `stopped` when a person's stop was in flight (`worker_restart`
 * and any other error, ruling 2); `provider_unavailable` and a daily ceiling start a new run on the
 * same attempt later; the rest change nothing and never resume by themselves (ruling 17). Late
 * output of a stopped, failed or superseded attempt is kept as `attempt.late_result` evidence.
 */
async function applyAttemptEffect(
  tx: Tx,
  run: RunRow,
  task: Awaited<ReturnType<typeof lockTask>>,
  attempt: Parameters<typeof finishAttempt>[2],
  outcome: 'completed' | 'failed' | 'stopped',
  error: RunError | undefined,
  input: EndRunInput,
  now: Date,
): Promise<void> {
  const attemptNo = attempt.attempt_no;
  const revokedAt = (run.token_revoked_at ?? now).toISOString();
  const evidence =
    input.stopEvidence ??
    (input.exit
      ? `exit:${input.exit.signal ?? String(input.exit.code ?? 'unknown')} token_revoked_at:${revokedAt}`
      : undefined);
  const who = { principalId: run.agent_principal_id, realPrincipalId: run.agent_principal_id };
  const current = attemptNo === task.current_attempt_no;
  const live = attempt.state === 'starting' || attempt.state === 'running';
  let late = !current;
  if (outcome === 'completed') {
    await parkOnOpenWork(tx, {
      workspaceId: run.workspace_id,
      taskId: task.id,
      attemptNo,
      agentPrincipalId: run.agent_principal_id,
    });
  } else if (outcome === 'stopped') {
    if (attempt.state !== 'ended') {
      await finishAttempt(tx, task, attempt, 'stopped', {
        who,
        stopEvidence: evidence ?? `exit:unknown token_revoked_at:${revokedAt}`,
      });
    }
    late = true;
  } else if (error) {
    const effect = attemptEffectOf(error);
    const stopping = attempt.state === 'stopping' || attempt.state === 'unresolved';
    if (effect === 'fail' && attempt.state !== 'ended') {
      if (stopping) {
        await finishAttempt(tx, task, attempt, 'stopped', {
          who,
          stopEvidence:
            error === 'worker_restart'
              ? 'worker_restart'
              : `run_failed:${error} token_revoked_at:${now.toISOString()}`,
        });
      } else {
        await finishAttempt(tx, task, attempt, 'failed', {
          who,
          ...(evidence ? { stopEvidence: evidence } : {}),
        });
      }
      late = true;
    } else if ((effect === 'retry_60s' || effect === 'retry_next_day') && current && live) {
      const fresh = await lockTask(tx, run.workspace_id, task.id);
      if (fresh.status === 'active') {
        const runAt =
          effect === 'retry_60s' ? new Date(now.getTime() + 60_000) : nextUtcResume(now);
        await createAttemptRun(tx, fresh, attemptNo, { runAt });
        if (effect === 'retry_next_day') {
          await notifyTask(
            tx,
            fresh,
            fresh.owner_principal_id,
            1,
            'task.spend_ceiling',
            `task:${task.id}:ceiling:${attemptNo}:${runAt.toISOString().slice(0, 10)}`,
          );
        }
      }
    }
  }
  if (input.lateTail && late) {
    await writeLateResult(tx, {
      workspaceId: run.workspace_id,
      roomId: task.room_id,
      taskId: task.id,
      attemptNo,
      agentPrincipalId: run.agent_principal_id,
      runId: run.id,
      source: 'supervisor',
      text: input.lateTail,
    });
  }
  await startNextForAttempt(tx, run.workspace_id, task.id, attemptNo);
}
