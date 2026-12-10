import type { Tx } from '@koinos/db';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { endRunInTx } from '../runs/end.js';
import { finishAttempt } from './attempt-end.js';
import { lockTask, type TaskRow } from './guard.js';
import { notifyTask, setStatus, type Who } from './lifecycle.js';

const LIVE_PROCESS = ['starting', 'running', 'paused_provider'];

/**
 * 05 Attempt `stop` (Q-03): the confirmed stop starts here. In one transaction the live run's token
 * is revoked, the attempt goes `stopping` with `stop_requested_at`, and `attempt.stopping` is
 * written. The supervisor sees the revoked token, stops the process and reports its exit
 * (`confirmAttemptStop`). With no process to stop (a queued run, or none), the stop confirms at once
 * (ruling 3 on #35): the queued run fails `superseded` and the attempt ends `stopped` with evidence
 * `no_process`. An external attempt is `conflict` (ruling 5: INV-21). Stopping a `stopping` attempt
 * changes nothing. A person's stop never restarts the attempt.
 */
export async function requestAttemptStop(
  tx: Tx,
  workspaceId: string,
  taskId: string,
  attemptNo: number,
  who: Who,
): Promise<void> {
  const task = await lockTask(tx, workspaceId, taskId);
  const attempt = await tx
    .selectFrom('attempt')
    .selectAll()
    .where('task_id', '=', taskId)
    .where('attempt_no', '=', attemptNo)
    .forUpdate()
    .executeTakeFirst();
  if (!attempt || attempt.attempt_no !== task.current_attempt_no || attempt.state === 'ended') {
    throw new KoinosError('fenced', 'This attempt is no longer the current one');
  }
  if (attempt.state === 'stopping' || attempt.state === 'unresolved') return;
  if (attempt.executor_kind !== 'internal') {
    throw new KoinosError('conflict', 'An external attempt cannot be stopped; wait for its lease');
  }
  const now = new Date();
  // Lock order (04): run before task. The task is already held, so a run another transaction
  // holds is skipped, never waited for: the holder is a claim (it then finds the attempt stopping
  // and supersedes the run) or an end (it revokes the token itself). Waiting would deadlock.
  const runs = await tx
    .selectFrom('run')
    .select(['id', 'state'])
    .where('task_id', '=', taskId)
    .where('attempt_no', '=', attemptNo)
    .where('state', 'in', ['queued', ...LIVE_PROCESS])
    .orderBy('id')
    .forUpdate()
    .skipLocked()
    .execute();
  const liveIds = runs.filter((r) => r.state !== 'queued').map((r) => r.id);
  const revoked = liveIds.length
    ? await tx
        .updateTable('run')
        .set({ token_revoked_at: now })
        .where('id', 'in', liveIds)
        .where('token_revoked_at', 'is', null)
        .returning('id')
        .execute()
    : [];
  await tx
    .updateTable('attempt')
    .set({ state: 'stopping', stop_requested_at: now })
    .where('task_id', '=', taskId)
    .where('attempt_no', '=', attemptNo)
    .execute();
  await appendEvent(tx, {
    workspaceId,
    roomId: task.room_id,
    kind: 'attempt.stopping',
    subjectKind: 'attempt',
    subjectId: taskId,
    actorPrincipalId: who.principalId,
    realPrincipalId: who.realPrincipalId,
    payload: { taskId, attemptNo, revokedRuns: revoked.length },
  });
  const process = await tx
    .selectFrom('run')
    .select('id')
    .where('task_id', '=', taskId)
    .where('attempt_no', '=', attemptNo)
    .where('state', 'in', LIVE_PROCESS)
    .executeTakeFirst();
  if (process) return;
  const queued = runs.filter((r) => r.state === 'queued');
  for (const r of queued) {
    await endRunInTx(tx, { runId: r.id, outcome: 'failed', error: 'superseded' });
  }
  const fresh = await lockTask(tx, workspaceId, taskId);
  await finishAttempt(tx, fresh, { ...attempt, state: 'stopping' }, 'stopped', {
    who,
    stopEvidence: `no_process token_revoked_at:${now.toISOString()}`,
  });
}

/**
 * 05 Task `cancel` / `fail` side effect, in the command's transaction after the task became
 * terminal: a live internal attempt is stopped (the confirmed stop, so it ends through
 * `finishAttempt`), a live external one ends `cancelled` at once (its lease is moot, INV-21). With
 * no live attempt nothing happens.
 */
export async function stopLiveAttemptOnClose(tx: Tx, task: TaskRow, who: Who): Promise<void> {
  const attempt = await tx
    .selectFrom('attempt')
    .selectAll()
    .where('task_id', '=', task.id)
    .where('attempt_no', '=', task.current_attempt_no)
    .where('state', '<>', 'ended')
    .forUpdate()
    .executeTakeFirst();
  if (!attempt) return;
  if (attempt.executor_kind === 'internal') {
    await requestAttemptStop(tx, task.workspace_id, task.id, attempt.attempt_no, who);
  } else {
    await finishAttempt(tx, task, attempt, 'cancelled', { who });
  }
}

/**
 * The supervisor observed the process exit after a stop (or a late exit of an `unresolved` one): the
 * run ends `stopped` and its attempt `ended(stopped)` with evidence `exit:<code|signal>
 * token_revoked_at:<ts>` (Q-03), in one transaction. Returns false when the run already ended.
 */
export async function confirmAttemptStop(
  tx: Tx,
  runId: string,
  exit: { code: number | null; signal: string | null; tail?: string },
): Promise<boolean> {
  return endRunInTx(tx, {
    runId,
    outcome: 'stopped',
    exit: { code: exit.code, signal: exit.signal },
    ...(exit.tail ? { lateTail: exit.tail } : {}),
  });
}

/**
 * The supervisor could not confirm the exit within its limit (05 Attempt): the attempt goes
 * `unresolved` and its task `recovering` (P1 to the owner); independent tasks continue and every
 * restart is refused while it lasts (INV-19). A later exit calls `confirmAttemptStop`.
 */
export async function markAttemptUnresolved(tx: Tx, runId: string): Promise<boolean> {
  const run = await tx
    .selectFrom('run')
    .select(['workspace_id', 'task_id', 'attempt_no', 'agent_principal_id'])
    .where('id', '=', runId)
    .executeTakeFirst();
  if (!run?.task_id || run.attempt_no === null) return false;
  // Lock order (04): the run, then its task.
  await tx.selectFrom('run').select('id').where('id', '=', runId).forUpdate().execute();
  const task = await lockTask(tx, run.workspace_id, run.task_id);
  const changed = await tx
    .updateTable('attempt')
    .set({ state: 'unresolved' })
    .where('task_id', '=', task.id)
    .where('attempt_no', '=', run.attempt_no)
    .where('state', 'in', ['starting', 'running', 'stopping'])
    .returning('attempt_no')
    .executeTakeFirst();
  if (!changed) return false;
  // A run whose process cannot be confirmed gone must not keep a usable token (INV-30).
  await tx
    .updateTable('run')
    .set({ token_revoked_at: new Date() })
    .where('id', '=', runId)
    .where('token_revoked_at', 'is', null)
    .execute();
  const who = { principalId: run.agent_principal_id, realPrincipalId: run.agent_principal_id };
  await appendEvent(tx, {
    workspaceId: task.workspace_id,
    roomId: task.room_id,
    kind: 'attempt.unresolved',
    subjectKind: 'attempt',
    subjectId: task.id,
    actorPrincipalId: who.principalId,
    realPrincipalId: who.realPrincipalId,
    payload: { taskId: task.id, attemptNo: run.attempt_no },
  });
  if (task.status === 'active' || task.status === 'waiting') {
    const recovering = await setStatus(tx, task, 'recover', who, {
      reason: 'unresolved',
      payload: { attemptNo: run.attempt_no },
    });
    await notifyTask(
      tx,
      recovering,
      recovering.owner_principal_id,
      1,
      'task.unresolved',
      `task:${task.id}:unresolved:${run.attempt_no}`,
    );
  }
  return true;
}
