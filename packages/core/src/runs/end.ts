import type { RunError } from '@koinos/contracts';
import { enqueue, withTx, type Db, type Tx } from '@koinos/db';
import { emitReplyRequestEvent, refreshQueuedPositions } from '../chat/reply-requests.js';
import { appendEvent } from '../feed/append.js';
import { parkOnOpenWork } from '../tasks/attempt-end.js';
import { startNextForPair } from './create.js';

export interface EndRunInput {
  runId: string;
  outcome: 'completed' | 'failed' | 'stopped';
  /** Required for `failed`. */
  error?: RunError;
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
  await tx
    .updateTable('run')
    .set({
      state: input.outcome,
      error: input.outcome === 'completed' ? null : (input.error ?? null),
      token_revoked_at: now,
      ended_at: now,
    })
    .where('id', '=', run.id)
    .execute();
  await appendEvent(tx, {
    workspaceId: run.workspace_id,
    roomId: run.room_id,
    kind: `run.${input.outcome}`,
    subjectKind: 'run',
    subjectId: run.id,
    actorPrincipalId: run.agent_principal_id,
    realPrincipalId: run.agent_principal_id,
    payload: { runId: run.id, error: input.error ?? null },
  });
  if (run.task_id && input.outcome === 'completed') {
    await parkOnOpenWork(tx, {
      workspaceId: run.workspace_id,
      taskId: run.task_id,
      attemptNo: run.attempt_no,
      agentPrincipalId: run.agent_principal_id,
    });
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
  const runs = await tx
    .selectFrom('run')
    .select('id')
    .where('workspace_id', '=', workspaceId)
    .where('state', '=', 'queued')
    .forUpdate()
    .execute();
  for (const r of runs) await endRunInTx(tx, { runId: r.id, outcome: 'failed', error: reason });
  return runs.length;
}
