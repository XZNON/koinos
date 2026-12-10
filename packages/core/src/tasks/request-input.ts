import type { RequestInputInput, RequestInputOutput } from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import { roomReaders } from '../authz/audience.js';
import type { WaitingTask } from '../chat/router.js';
import { runCommand } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { createAttemptRun } from '../runs/create.js';
import type { RunAuth } from '../runs/token.js';
import { lockTask, type TaskRow } from './guard.js';
import { notifyTask, setStatus, type Who } from './lifecycle.js';

/**
 * 07 `request_input` for a run token (INV-18, 05 Task `wait`): fenced like `checkpoint`, in the same
 * transaction as the write. The question is an agent-authored message in the task's room (ruling 13
 * on #35): `run_id` set, no addressed agents, so it routes nobody (INV-08). The task goes
 * `active → waiting(input)` on that message and the person gets a P1. The attempt stays live; the
 * person's reply in the message's thread wakes it (R3, `wakeWaitingTask`). A task already waiting is
 * `conflict`, not stale, so it leaves no late-result evidence (ruling 20). Idempotent on the
 * JSON-RPC request ID.
 */
export async function bridgeRequestInput(
  db: Db,
  auth: RunAuth,
  input: RequestInputInput,
  callId: string | number,
): Promise<RequestInputOutput> {
  const result = await runCommand<RequestInputOutput>(
    db,
    {
      principalId: auth.agentPrincipalId,
      commandKey: `run:${auth.runId}:${String(callId)}`,
      routeId: 'mcp request_input',
      authorize: async () => {},
      body: input,
    },
    async (tx) => {
      const run = await tx
        .selectFrom('run')
        .select(['task_id', 'attempt_no', 'read_only', 'control_generation', 'token_revoked_at'])
        .where('id', '=', auth.runId)
        .forUpdate()
        .executeTakeFirst();
      if (!run || run.token_revoked_at) {
        throw new KoinosError('unauthenticated', 'The run has ended');
      }
      if (!run.task_id || run.attempt_no === null || run.read_only) {
        throw new KoinosError('forbidden', 'Only an attempt run can request input');
      }
      // Lock order: task → room (appendEvent) → notification.
      const task = await lockTask(tx, auth.workspaceId, run.task_id);
      const attempt = await tx
        .selectFrom('attempt')
        .select('state')
        .where('task_id', '=', task.id)
        .where('attempt_no', '=', run.attempt_no)
        .forUpdate()
        .executeTakeFirst();
      if (attempt && run.attempt_no === task.current_attempt_no && task.status === 'waiting') {
        throw new KoinosError('conflict', 'The task is already waiting', { status: task.status });
      }
      if (
        !attempt ||
        attempt.state !== 'running' ||
        run.attempt_no !== task.current_attempt_no ||
        task.status !== 'active'
      ) {
        throw new KoinosError('fenced', 'This attempt is no longer the current one');
      }
      if (run.control_generation !== task.control_generation) {
        throw new KoinosError('stale_generation', 'The control changed hands during this run');
      }
      const person = await tx
        .selectFrom('principal')
        .select(['id', 'kind', 'display_name'])
        .where('id', '=', input.person_id)
        .where('workspace_id', '=', auth.workspaceId)
        .where('status', '=', 'active')
        .executeTakeFirst();
      const readers = (await roomReaders(tx, [task.room_id])).get(task.room_id);
      if (!person || person.kind !== 'user' || !readers?.has(person.id)) {
        throw new KoinosError('forbidden', 'The person cannot take part in this room');
      }
      const messageId = crypto.randomUUID();
      const event = await appendEvent(tx, {
        workspaceId: task.workspace_id,
        roomId: task.room_id,
        kind: 'message.created',
        subjectKind: 'message',
        subjectId: messageId,
        actorPrincipalId: auth.agentPrincipalId,
        realPrincipalId: auth.agentPrincipalId,
        payload: { messageId },
      });
      await tx
        .insertInto('message')
        .values({
          id: messageId,
          workspace_id: task.workspace_id,
          room_id: task.room_id,
          seq: event.seq,
          author_principal_id: auth.agentPrincipalId,
          real_principal_id: auth.agentPrincipalId,
          body: `For ${person.display_name}: ${input.question}`,
          addressed_ids: [],
          run_id: auth.runId,
        })
        .execute();
      const who = { principalId: auth.agentPrincipalId, realPrincipalId: auth.agentPrincipalId };
      const waiting = await setStatus(tx, task, 'wait', who, {
        reason: 'input',
        payload: { attemptNo: run.attempt_no, runId: auth.runId, waitingMessageId: messageId },
        set: {
          waiting_kind: 'input',
          waiting_on_principal_id: person.id,
          waiting_message_id: messageId,
        },
      });
      await notifyTask(
        tx,
        waiting,
        person.id,
        1,
        'task.input_requested',
        `task:${task.id}:input:${messageId}`,
      );
      return { status: 200, body: { message_id: messageId } };
    },
  );
  return result.body;
}

/**
 * Locks, in id order and before the caller writes any event (lock order: task → room), the tasks
 * of `roomId` waiting for `authorId` on the thread `threadRootId`. A concurrent stop that already
 * moved the task leaves no match. Returns what the router (R3) needs.
 */
export async function lockWaitingTasks(
  tx: Tx,
  input: { workspaceId: string; roomId: string; threadRootId: string; authorId: string },
): Promise<WaitingTask[]> {
  const rows = await tx
    .selectFrom('task')
    .select(['id', 'waiting_message_id', 'waiting_on_principal_id'])
    .where('workspace_id', '=', input.workspaceId)
    .where('room_id', '=', input.roomId)
    .where('status', '=', 'waiting')
    .where('waiting_kind', '=', 'input')
    .where('waiting_message_id', '=', input.threadRootId)
    .where('waiting_on_principal_id', '=', input.authorId)
    .orderBy('id')
    .forUpdate()
    .execute();
  return rows.flatMap((r) =>
    r.waiting_message_id && r.waiting_on_principal_id
      ? [
          {
            id: r.id,
            waitingMessageId: r.waiting_message_id,
            waitingOnPrincipalId: r.waiting_on_principal_id,
          },
        ]
      : [],
  );
}

/**
 * R3 wake (05 `waiting → active`): the task goes `active` and its live current attempt gets a new
 * run, which counts no restart (08 §3 step 6; one live run per attempt, so a second waits `queued`).
 * The event payload records `{waitingMessageId, replyMessageId}` for section 4 (ruling 11). The
 * caller holds the task lock. With no live attempt the wake starts nothing here (a stop moves the
 * task to `recovering`, so this does not happen) and the task stays waiting.
 */
export async function wakeWaitingTask(
  tx: Tx,
  task: TaskRow,
  who: Who,
  replyMessageId: string,
): Promise<TaskRow> {
  if (task.status !== 'waiting' || task.waiting_kind !== 'input') return task;
  const live = await tx
    .selectFrom('attempt')
    .select(['attempt_no', 'executor_kind'])
    .where('task_id', '=', task.id)
    .where('attempt_no', '=', task.current_attempt_no)
    .where('state', 'in', ['starting', 'running'])
    .executeTakeFirst();
  if (!live) return task;
  const active = await setStatus(tx, task, 'wake', who, {
    reason: 'input',
    payload: { waitingMessageId: task.waiting_message_id, replyMessageId },
  });
  // An external attempt polls for the reply itself; no run is started for it (D23).
  if (live.executor_kind === 'internal') await createAttemptRun(tx, active, live.attempt_no);
  return active;
}
