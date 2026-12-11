import type {
  AskOutput,
  CheckpointOutput,
  DelegateOutput,
  PatAskInput,
  PatCheckpointInput,
  PatDelegateInput,
  PatReportInput,
  PatRequestInputInput,
  ReportOutput,
  RequestInputOutput,
} from '@koinos/contracts';
import type { Db } from '@koinos/db';
import { roomReaders } from '../authz/audience.js';
import { runCommand } from '../commands/receipts.js';
import { KoinosError, isKoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import type { PatAuth } from '../pat/token.js';
import { endAttemptCompleted } from './attempt-end.js';
import { authorizePatTask, lockCurrentExternalAttempt } from './external.js';
import { askTarget } from '../releases/ask.js';
import { delegateChild } from './delegate.js';
import { notifyTask, setStatus } from './lifecycle.js';
import { recordPatLateResult } from './late-result.js';

interface Named {
  command_key: string;
  task_id: string;
  attempt_no: number;
}

/**
 * Runs a PAT attempt-bound write; a `fenced` refusal (the attempt is stale, or its lease ended at or
 * before `now`, ruling 1) keeps the call's input as late-result evidence in its own transaction and
 * rethrows (INV-18). `forbidden` (an attempt the agent does not execute, ruling 3) records nothing.
 */
async function withLateResult<T>(
  db: Db,
  auth: PatAuth,
  tool: string,
  input: Named,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (isKoinosError(err) && err.code === 'fenced') {
      const { command_key, ...args } = input;
      await recordPatLateResult(db, auth, {
        taskId: input.task_id,
        attemptNo: input.attempt_no,
        commandKey: command_key,
        tool,
        args,
      });
    }
    throw err;
  }
}

/** 07 `checkpoint` for a PAT: fenced like the run form plus the lease; merged into the attempt's checkpoint. */
export function patCheckpoint(
  db: Db,
  auth: PatAuth,
  input: PatCheckpointInput,
  now: Date,
): Promise<CheckpointOutput> {
  return withLateResult(db, auth, 'checkpoint', input, async () => {
    const { command_key, task_id, attempt_no, ...fields } = input;
    const result = await runCommand<CheckpointOutput>(
      db,
      {
        principalId: auth.agent.principalId,
        commandKey: command_key,
        routeId: 'mcp pat checkpoint',
        authorize: async (d) => {
          await authorizePatTask(d, auth, task_id);
        },
        body: { task_id, attempt_no, ...fields },
      },
      async (tx) => {
        const { task, attempt } = await lockCurrentExternalAttempt(
          tx,
          auth,
          task_id,
          attempt_no,
          now,
          { allowWaiting: true },
        );
        const merged = { ...(attempt.checkpoint as Record<string, unknown>), ...fields };
        await tx
          .updateTable('attempt')
          .set({ checkpoint: JSON.stringify(merged) })
          .where('task_id', '=', task.id)
          .where('attempt_no', '=', attempt_no)
          .execute();
        await appendEvent(tx, {
          workspaceId: task.workspace_id,
          roomId: task.room_id,
          kind: 'attempt.checkpoint_saved',
          subjectKind: 'attempt',
          subjectId: task.id,
          actorPrincipalId: auth.agent.principalId,
          realPrincipalId: auth.agent.principalId,
          payload: { taskId: task.id, attemptNo: attempt_no, nextStep: fields.next_step },
        });
        return { status: 200, body: { saved_at: now.toISOString() } };
      },
    );
    return result.body;
  });
}

/** 07 `report` for a PAT: the attempt ends `completed` and the task goes to review or done (05). */
export function patReport(
  db: Db,
  auth: PatAuth,
  input: PatReportInput,
  now: Date,
): Promise<ReportOutput> {
  return withLateResult(db, auth, 'report', input, async () => {
    const { command_key, task_id, attempt_no, ...fields } = input;
    const result = await runCommand<ReportOutput>(
      db,
      {
        principalId: auth.agent.principalId,
        commandKey: command_key,
        routeId: 'mcp pat report',
        authorize: async (d) => {
          await authorizePatTask(d, auth, task_id);
        },
        body: { task_id, attempt_no, ...fields },
      },
      async (tx) => {
        await lockCurrentExternalAttempt(tx, auth, task_id, attempt_no, now, {
          allowWaiting: true,
        });
        const task = await endAttemptCompleted(tx, {
          workspaceId: auth.workspaceId,
          taskId: task_id,
          attemptNo: attempt_no,
          agentPrincipalId: auth.agent.principalId,
          report: {
            summary: fields.summary,
            ...(fields.outcome ? { outcome: fields.outcome } : {}),
            ...(fields.details ? { details: fields.details } : {}),
            evidenceRefs: fields.evidence_refs,
            citedDecisionRevisionIds: fields.cited_decision_revision_ids,
            ...(fields.answer ? { answer: fields.answer } : {}),
          },
        });
        return {
          status: 200,
          body: { task_status: task.status as ReportOutput['task_status'] },
        };
      },
    );
    return result.body;
  });
}

/**
 * 07 `request_input` for a PAT: like the run form (an agent-authored question in the task's room,
 * the task `active → waiting(input)`, a P1 to the person), fenced on the attempt and its lease.
 */
export function patRequestInput(
  db: Db,
  auth: PatAuth,
  input: PatRequestInputInput,
  now: Date,
): Promise<RequestInputOutput> {
  return withLateResult(db, auth, 'request_input', input, async () => {
    const { command_key, task_id, attempt_no, ...fields } = input;
    const result = await runCommand<RequestInputOutput>(
      db,
      {
        principalId: auth.agent.principalId,
        commandKey: command_key,
        routeId: 'mcp pat request_input',
        authorize: async (d) => {
          await authorizePatTask(d, auth, task_id);
        },
        body: { task_id, attempt_no, ...fields },
      },
      async (tx) => {
        const { task } = await lockCurrentExternalAttempt(tx, auth, task_id, attempt_no, now, {
          allowWaiting: true,
        });
        if (task.status === 'waiting') {
          throw new KoinosError('conflict', 'The task is already waiting', {
            status: task.status,
          });
        }
        const person = await tx
          .selectFrom('principal')
          .select(['id', 'kind', 'display_name'])
          .where('id', '=', fields.person_id)
          .where('workspace_id', '=', auth.workspaceId)
          .where('status', '=', 'active')
          .executeTakeFirst();
        const readers = (await roomReaders(tx, [task.room_id])).get(task.room_id);
        if (!person || person.kind !== 'user' || !readers?.has(person.id)) {
          throw new KoinosError('forbidden', 'The person cannot take part in this room');
        }
        const messageId = crypto.randomUUID();
        const agentId = auth.agent.principalId;
        const event = await appendEvent(tx, {
          workspaceId: task.workspace_id,
          roomId: task.room_id,
          kind: 'message.created',
          subjectKind: 'message',
          subjectId: messageId,
          actorPrincipalId: agentId,
          realPrincipalId: agentId,
          payload: { messageId },
        });
        await tx
          .insertInto('message')
          .values({
            id: messageId,
            workspace_id: task.workspace_id,
            room_id: task.room_id,
            seq: event.seq,
            author_principal_id: agentId,
            real_principal_id: agentId,
            body: `For ${person.display_name}: ${fields.question}`,
            addressed_ids: [],
          })
          .execute();
        const waiting = await setStatus(
          tx,
          task,
          'wait',
          { principalId: agentId, realPrincipalId: agentId },
          {
            reason: 'input',
            payload: { attemptNo: attempt_no, waitingMessageId: messageId },
            set: {
              waiting_kind: 'input',
              waiting_on_principal_id: person.id,
              waiting_message_id: messageId,
            },
          },
        );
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
  });
}

/** The caller grant of a PAT `delegate` (ruling 12 on #46): the PAT tool set a child may hold. */
export const PAT_DELEGATE_GRANT: readonly string[] = [
  'get',
  'reply',
  'save_draft',
  'propose_send',
  'delegate',
  'propose_decision',
  'ask',
];

/**
 * 07 `delegate` for a PAT: a child of the task the agent holds, fenced on the attempt and its lease.
 * The person's room access is checked; the child's grant is requested ∩ the PAT tool set ∩ the
 * assignee's (INV-07), and the child is created by the agent for the task's owner.
 */
export function patDelegate(
  db: Db,
  auth: PatAuth,
  input: PatDelegateInput,
  now: Date,
): Promise<DelegateOutput> {
  return withLateResult(db, auth, 'delegate', input, async () => {
    const { command_key, task_id, attempt_no, ...fields } = input;
    const result = await runCommand<DelegateOutput>(
      db,
      {
        principalId: auth.agent.principalId,
        commandKey: command_key,
        routeId: 'mcp pat delegate',
        authorize: async (d) => {
          await authorizePatTask(d, auth, task_id);
        },
        body: { task_id, attempt_no, ...fields },
      },
      async (tx) => {
        const { task } = await lockCurrentExternalAttempt(tx, auth, task_id, attempt_no, now);
        return delegateChild(db, tx, {
          workspaceId: auth.workspaceId,
          roomId: task.room_id,
          parent: task,
          ownerId: task.owner_principal_id,
          agentPrincipalId: auth.agent.principalId,
          realPrincipalId: auth.agent.principalId,
          callerGrant: PAT_DELEGATE_GRANT,
          callerRoute: null,
          replyRequestId: null,
          commandKey: command_key,
          input: fields,
        });
      },
    );
    return result.body;
  });
}

/**
 * 07 `ask` for a PAT: a question task in another room, from a task the agent holds (fenced on the
 * attempt and its lease). Authority is the person's: they need `room.ask` there (INV-04); the agent is
 * only the label. Counts, the open-pair rule and the escalation are the run form's (INV-08).
 */
export function patAsk(db: Db, auth: PatAuth, input: PatAskInput, now: Date): Promise<AskOutput> {
  return withLateResult(db, auth, 'ask', input, async () => {
    const { command_key, task_id, attempt_no, ...fields } = input;
    const result = await runCommand<AskOutput>(
      db,
      {
        principalId: auth.agent.principalId,
        commandKey: command_key,
        routeId: 'mcp pat ask',
        authorize: async (d) => {
          await authorizePatTask(d, auth, task_id);
        },
        body: { task_id, attempt_no, ...fields },
      },
      async (tx) => {
        const { task } = await lockCurrentExternalAttempt(tx, auth, task_id, attempt_no, now);
        const room = await tx
          .selectFrom('room')
          .select('kind')
          .where('id', '=', task.room_id)
          .executeTakeFirst();
        if (!room || room.kind === 'home') {
          throw new KoinosError('forbidden', 'A Home task cannot ask another room');
        }
        return askTarget(db, tx, {
          workspaceId: auth.workspaceId,
          audienceRoomId: task.room_id,
          agentPrincipalId: auth.agent.principalId,
          actingForPrincipalId: auth.person.principalId,
          checkAgent: false,
          commandKey: command_key,
          asker: {
            kind: 'task',
            id: task.id,
            askCount: task.ask_count,
            ownerId: task.owner_principal_id,
          },
          input: fields,
        });
      },
    );
    return result.body;
  });
}
