import {
  LEASE_MINUTES,
  type ClaimTaskInput,
  type ClaimTaskOutput,
  type ReleaseTaskInput,
  type ReleaseTaskOutput,
  type RenewLeaseInput,
  type RenewLeaseOutput,
} from '@koinos/contracts';
import { deferClaimed, enqueue, withTx, type Db, type JobClaim, type Tx } from '@koinos/db';
import { authorizeRoom } from '../authz/load.js';
import { runCommand } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { getSystemPrincipalId } from '../places/workspaces.js';
import type { PatAuth } from '../pat/token.js';
import { finishAttempt, type AttemptRow } from './attempt-end.js';
import { canStartAttempt } from './attempt-start.js';
import { readableTask } from './commands.js';
import { isOwnerOrLead, lockTask, taskController, type TaskRow } from './guard.js';
import { hasOpenWork, setStatus, type Who } from './lifecycle.js';
import { hasLiveAttempt } from './recovery.js';

/** Lock order (04): task, then attempt, then (through `appendEvent`) the room. Never the reverse. */

export const leaseEnd = (now: Date): Date => new Date(now.getTime() + LEASE_MINUTES * 60_000);
export const leaseJobKey = (taskId: string, attemptNo: number): string =>
  `lease:${taskId}:${attemptNo}`;

const agentWho = (auth: PatAuth): Who => ({
  principalId: auth.agent.principalId,
  realPrincipalId: auth.agent.principalId,
});

/** The person must read the task's room and have `direct` access (07): else `not_found`/`forbidden`. */
export async function authorizePatTask(db: Db, auth: PatAuth, taskId: string): Promise<TaskRow> {
  const task = await readableTask(db, auth.person, taskId);
  await authorizeRoom(db, auth.person, task.room_id, 'room.post');
  return task;
}

/**
 * Locks task then attempt and applies the fence of INV-18/INV-21 for a PAT call: an attempt the
 * agent does not execute is `forbidden` (ruling 3, no late result); one that is not the current,
 * `running` attempt, or whose lease ended at or before `now` (ruling 1), or whose task is not open,
 * is `fenced`.
 */
export async function lockCurrentExternalAttempt(
  tx: Tx,
  auth: PatAuth,
  taskId: string,
  attemptNo: number,
  now: Date,
  options: { allowWaiting?: boolean } = {},
): Promise<{ task: TaskRow; attempt: AttemptRow }> {
  const task = await lockTask(tx, auth.workspaceId, taskId);
  const attempt = await tx
    .selectFrom('attempt')
    .selectAll()
    .where('task_id', '=', task.id)
    .where('attempt_no', '=', attemptNo)
    .forUpdate()
    .executeTakeFirst();
  if (!attempt) throw new KoinosError('not_found', 'Not found');
  if (attempt.executor_principal_id !== auth.agent.principalId) {
    throw new KoinosError('forbidden', 'This attempt is not yours');
  }
  const open = task.status === 'active' || (options.allowWaiting && task.status === 'waiting');
  if (
    attempt.attempt_no !== task.current_attempt_no ||
    attempt.state !== 'running' ||
    !attempt.lease_expires_at ||
    attempt.lease_expires_at.getTime() <= now.getTime() ||
    !open
  ) {
    throw new KoinosError('fenced', 'This attempt is no longer the current one');
  }
  return { task, attempt };
}

/**
 * 07 `claim_task` (D23), in one transaction: task `offered` to this agent or its person, or
 * `unassigned` and the person is owner or lead and the task's controller (ruling 4); no live attempt;
 * the person has `direct` access; the S8 start gate is open. The task becomes `active` with the agent
 * as assignee; attempt `current + 1` is `external`, `running`, leased for 10 minutes with the
 * previous checkpoint copied; the `attempt.lease_expiry` job is queued at the expiry. A task with open
 * children, asks or dependencies is parked at once (the S5 rule, ruling 2).
 */
export async function claimTask(
  db: Db,
  auth: PatAuth,
  input: ClaimTaskInput,
  now: Date,
): Promise<ClaimTaskOutput> {
  const result = await runCommand<ClaimTaskOutput>(
    db,
    {
      principalId: auth.agent.principalId,
      commandKey: input.command_key,
      routeId: 'mcp claim_task',
      authorize: async (d) => {
        await authorizePatTask(d, auth, input.task_id);
      },
      body: { task_id: input.task_id },
    },
    async (tx) => {
      const task = await lockTask(tx, auth.workspaceId, input.task_id);
      const who = agentWho(auth);
      const agentId = auth.agent.principalId;
      if (task.status === 'offered') {
        if (
          task.assignee_principal_id !== agentId &&
          task.assignee_principal_id !== auth.person.principalId
        ) {
          throw new KoinosError('forbidden', 'The task is offered to someone else');
        }
      } else if (task.status === 'unassigned') {
        if (
          !(await isOwnerOrLead(tx, auth.person, task)) ||
          taskController(task) !== auth.person.principalId
        ) {
          throw new KoinosError(
            'forbidden',
            'Only the task owner or lead who controls it can claim',
          );
        }
      } else {
        throw new KoinosError('conflict', `A ${task.status} task cannot be claimed`, {
          status: task.status,
        });
      }
      if (await hasLiveAttempt(tx, task.id)) {
        throw new KoinosError('conflict', 'The task still has a live attempt');
      }
      if (!(await canStartAttempt(tx, { kind: 'task', id: task.id }))) {
        throw new KoinosError('conflict', 'A transfer is pending; the task cannot start now');
      }
      const offered =
        task.status === 'unassigned'
          ? await setStatus(tx, task, 'assign', who, {
              set: { assignee_principal_id: agentId },
            })
          : task;
      const active = await setStatus(tx, offered, 'accept', who, {
        set: { assignee_principal_id: agentId },
        reason: 'claimed',
      });
      const previous = await tx
        .selectFrom('attempt')
        .select('checkpoint')
        .where('task_id', '=', task.id)
        .where('attempt_no', '=', task.current_attempt_no)
        .executeTakeFirst();
      const checkpoint = (previous?.checkpoint ?? {}) as Record<string, unknown>;
      const attemptNo = task.current_attempt_no + 1;
      const expires = leaseEnd(now);
      await tx
        .insertInto('attempt')
        .values({
          task_id: task.id,
          attempt_no: attemptNo,
          workspace_id: task.workspace_id,
          executor_principal_id: agentId,
          executor_kind: 'external',
          state: 'running',
          lease_expires_at: expires,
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
        actorPrincipalId: agentId,
        realPrincipalId: agentId,
        payload: {
          taskId: task.id,
          attemptNo,
          executorPrincipalId: agentId,
          executorKind: 'external',
          leaseExpiresAt: expires.toISOString(),
        },
      });
      await enqueue(tx, {
        lane: 'worker',
        kind: 'attempt.lease_expiry',
        workspaceId: task.workspace_id,
        payload: { task_id: task.id, attempt_no: attemptNo },
        dedupeKey: leaseJobKey(task.id, attemptNo),
        runAt: expires,
      });
      if (await hasOpenWork(tx, task.id)) {
        await setStatus(tx, active, 'wait', who, {
          set: { waiting_kind: 'dependency', waiting_on_principal_id: null },
          reason: 'dependency',
          payload: { attemptNo },
        });
      }
      return {
        status: 200,
        body: {
          attempt_no: attemptNo,
          lease_expires_at: expires.toISOString(),
          task: {
            title: task.title,
            brief: task.brief,
            expected_result: task.expected_result,
            completion_requires: [...task.completion_requires],
          },
          checkpoint,
        },
      };
    },
  );
  return result.body;
}

/**
 * 07 `renew_lease`: fenced unless the attempt is the agent's current `running` one and its lease
 * ends after `now`. Sets the lease to `now + 10 min`, moves the queued expiry job and writes
 * `attempt.lease_renewed` (hidden from chat, ruling 7), in one transaction.
 */
export async function renewLease(
  db: Db,
  auth: PatAuth,
  input: RenewLeaseInput,
  now: Date,
): Promise<RenewLeaseOutput> {
  const result = await runCommand<RenewLeaseOutput>(
    db,
    {
      principalId: auth.agent.principalId,
      commandKey: input.command_key,
      routeId: 'mcp renew_lease',
      authorize: async (d) => {
        await authorizePatTask(d, auth, input.task_id);
      },
      body: { task_id: input.task_id, attempt_no: input.attempt_no },
    },
    async (tx) => {
      const { task } = await lockCurrentExternalAttempt(
        tx,
        auth,
        input.task_id,
        input.attempt_no,
        now,
        { allowWaiting: true },
      );
      const expires = leaseEnd(now);
      await tx
        .updateTable('attempt')
        .set({ lease_expires_at: expires })
        .where('task_id', '=', task.id)
        .where('attempt_no', '=', input.attempt_no)
        .execute();
      await tx
        .updateTable('job')
        .set({ run_at: expires })
        .where('dedupe_key', '=', leaseJobKey(task.id, input.attempt_no))
        .where('state', '=', 'queued')
        .execute();
      await appendEvent(tx, {
        workspaceId: task.workspace_id,
        roomId: task.room_id,
        kind: 'attempt.lease_renewed',
        subjectKind: 'attempt',
        subjectId: task.id,
        actorPrincipalId: auth.agent.principalId,
        realPrincipalId: auth.agent.principalId,
        payload: {
          taskId: task.id,
          attemptNo: input.attempt_no,
          leaseExpiresAt: expires.toISOString(),
        },
      });
      return { status: 200, body: { lease_expires_at: expires.toISOString() } };
    },
  );
  return result.body;
}

/** 07 `release_task`: attempt `ended(released)`, task `unassigned`, P1 to the owner (05 Attempt). */
export async function releaseTask(
  db: Db,
  auth: PatAuth,
  input: ReleaseTaskInput,
  now: Date,
): Promise<ReleaseTaskOutput> {
  const result = await runCommand<ReleaseTaskOutput>(
    db,
    {
      principalId: auth.agent.principalId,
      commandKey: input.command_key,
      routeId: 'mcp release_task',
      authorize: async (d) => {
        await authorizePatTask(d, auth, input.task_id);
      },
      body: {
        task_id: input.task_id,
        attempt_no: input.attempt_no,
        reason: input.reason ?? null,
      },
    },
    async (tx) => {
      const { task, attempt } = await lockCurrentExternalAttempt(
        tx,
        auth,
        input.task_id,
        input.attempt_no,
        now,
        { allowWaiting: true },
      );
      await finishAttempt(tx, task, attempt, 'released', {
        who: agentWho(auth),
        ...(input.reason ? { reason: input.reason } : {}),
      });
      return { status: 200, body: { task_status: 'unassigned' as const } };
    },
  );
  return result.body;
}

export type LeaseExpiryOutcome = 'noop' | 'fenced' | 'rearmed';

/**
 * The `attempt.lease_expiry` job (08 §8, INV-21), idempotent under redelivery: locks task then
 * attempt; an attempt that is not live, external and current is a no-op. A lease that now ends after
 * `now` (renewed, or the job ran early) re-arms the job's own claim at the new expiry in the same
 * transaction (`deferClaimed`); otherwise the attempt ends `fenced`, the task goes `unassigned` and
 * the owner gets a P1 (`finishAttempt`). Koinos never assumes the external process stopped.
 */
export async function expireLease(
  db: Db,
  input: { taskId: string; attemptNo: number },
  now: Date,
  claim?: JobClaim,
): Promise<LeaseExpiryOutcome> {
  return withTx(db, async (tx) => {
    const task = await tx
      .selectFrom('task')
      .selectAll()
      .where('id', '=', input.taskId)
      .forUpdate()
      .executeTakeFirst();
    if (!task) return 'noop';
    const attempt = await tx
      .selectFrom('attempt')
      .selectAll()
      .where('task_id', '=', task.id)
      .where('attempt_no', '=', input.attemptNo)
      .forUpdate()
      .executeTakeFirst();
    if (
      !attempt ||
      attempt.executor_kind !== 'external' ||
      attempt.state === 'ended' ||
      attempt.attempt_no !== task.current_attempt_no ||
      !attempt.lease_expires_at
    ) {
      return 'noop';
    }
    if (attempt.lease_expires_at.getTime() > now.getTime()) {
      if (claim) await deferClaimed(tx, claim, attempt.lease_expires_at);
      return 'rearmed';
    }
    const system = await getSystemPrincipalId(tx, task.workspace_id).catch(
      () => attempt.executor_principal_id,
    );
    await finishAttempt(tx, task, attempt, 'fenced', {
      who: { principalId: system, realPrincipalId: system },
    });
    return 'fenced';
  });
}
