import type {
  AssignTaskBody,
  CreateTaskBody,
  TaskCommandBody,
  TaskDto,
  UpdateTaskBody,
} from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import { lockAskerOfAsk, onAskEndedUnanswered } from '../releases/asker-wake.js';
import { sql } from 'kysely';
import type { Actor } from '../authz/actor.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { authorizeRoom } from '../places/rooms.js';
import { assertController, lockRoomGeneration } from '../sends/guards.js';
import { stopLiveAttemptOnClose } from './attempt-stop.js';
import { hasLiveAttempt } from './recovery.js';
import { assertHelperAllowed, attachHelper, createHelperPrincipal, planHelper } from './helpers.js';
import { escalateLimit } from './escalate.js';
import {
  assertOwnerOrLead,
  assertTaskController,
  isOwnerOrLead,
  lockTask,
  lockTaskGeneration,
  type TaskRow,
} from './guard.js';
import {
  acceptTask,
  latestDefinition,
  loadPrincipal,
  notifyDependencyEnded,
  notifyTask,
  offerTo,
  requireReader,
  setStatus,
  type Who,
} from './lifecycle.js';
import { actsForAssignee } from './agent-offer.js';
import { buildTaskDto } from './read.js';
import { childDepth, childGrant } from './rules.js';

const ISSUE_KEY = /^[A-Z][A-Z0-9_]+-[0-9]+$/;
const ROUTES = {
  create: 'POST /rooms/:id/tasks',
  update: 'PATCH /tasks/:id',
  assign: 'POST /tasks/:id/assign',
  accept: 'POST /tasks/:id/accept',
  decline: 'POST /tasks/:id/decline',
  cancel: 'POST /tasks/:id/cancel',
  fail: 'POST /tasks/:id/fail',
} as const;

export const whoOf = (actor: Actor): Who => ({
  principalId: actor.principalId,
  realPrincipalId: actor.realPrincipalId,
});

export async function readableTask(db: Db, actor: Actor, taskId: string): Promise<TaskRow> {
  const task = await db
    .selectFrom('task')
    .selectAll()
    .where('id', '=', taskId)
    .where('workspace_id', '=', actor.workspaceId)
    .executeTakeFirst();
  if (!task) throw new KoinosError('not_found', 'Not found');
  await authorizeRoom(db, actor, task.room_id, 'room.read');
  return task;
}

/**
 * `POST /rooms/:id/tasks` G. With `parentTaskId` this is a delegation: the child lives in the
 * parent's room, its depth is `parent.depth + 1` (past 2 is `limit_exceeded` with one P1 to the
 * parent's owner, ruling 13) and its grant is the parent's `tool_grant` intersected with the
 * assignee definition's grant (INV-07, ruling 3).
 */
export function createTaskCommand(
  db: Db,
  actor: Actor,
  roomId: string,
  body: CreateTaskBody,
): Promise<CommandOutcome<TaskDto>> {
  return runCommand<TaskDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: ROUTES.create,
      authorize: async (d) => {
        await authorizeRoom(d, actor, roomId, 'room.post');
        await assertController(d, actor, roomId);
      },
      params: { id: roomId },
      body,
    },
    async (tx) => {
      let parent: TaskRow | undefined;
      let depth = 0;
      if (body.parentTaskId) {
        parent = await tx
          .selectFrom('task')
          .selectAll()
          .where('id', '=', body.parentTaskId)
          .where('workspace_id', '=', actor.workspaceId)
          .where('room_id', '=', roomId)
          // Lock order (04): task before room. The parent is locked here, before `lockRoomGeneration`, so a
          // parent attempt run that holds the task and waits for the room cannot deadlock with this command.
          .forUpdate()
          .executeTakeFirst();
        if (!parent)
          throw new KoinosError('validation_failed', 'The parent task is not in this room');
        if (
          !(await isOwnerOrLead(tx, actor, parent)) &&
          parent.assignee_principal_id !== actor.principalId
        ) {
          throw new KoinosError(
            'forbidden',
            'Only the parent owner, assignee or lead can delegate',
          );
        }
        try {
          depth = childDepth(parent.depth);
        } catch (err) {
          // Before any lock: the P1 is written on its own connection and survives this refusal.
          await escalateLimit(db, {
            workspaceId: actor.workspaceId,
            roomId,
            ownerId: parent.owner_principal_id,
            subjectKind: 'task',
            subjectId: parent.id,
            commandKey: body.commandKey,
          });
          throw err;
        }
      }
      await lockRoomGeneration(tx, actor.workspaceId, roomId, body.controlGeneration);
      if (body.jiraIssueKey !== undefined && !ISSUE_KEY.test(body.jiraIssueKey)) {
        throw new KoinosError('validation_failed', 'jiraIssueKey must look like ABC-123');
      }
      if (body.helper && body.assigneeId) {
        throw new KoinosError('validation_failed', 'Give an assignee or a helper, not both');
      }
      // S16 (D24): a person's helper has the template's default route and grant (and the parent task's grant).
      const plan = body.helper
        ? planHelper({
            kind: body.kind,
            requested: undefined,
            callerGrant: parent?.tool_grant ?? null,
            callerRoute: null,
          })
        : undefined;
      if (body.helper) {
        await assertHelperAllowed(db, tx, {
          workspaceId: actor.workspaceId,
          roomId,
          ownerId: parent?.owner_principal_id ?? actor.principalId,
          commandKey: body.commandKey,
          parentTaskId: parent?.id ?? null,
          replyRequestId: null,
        });
      }
      const helperId = body.helper
        ? await createHelperPrincipal(tx, actor.workspaceId, body.helper)
        : undefined;
      const assignee = helperId
        ? { id: helperId, kind: 'agent' as const }
        : body.assigneeId
          ? await requireReader(tx, actor.workspaceId, roomId, body.assigneeId, 'assignee')
          : null;
      if (body.reviewerId) {
        const reviewer = await requireReader(
          tx,
          actor.workspaceId,
          roomId,
          body.reviewerId,
          'reviewer',
        );
        if (reviewer.kind !== 'user') {
          throw new KoinosError('validation_failed', 'A reviewer is a person');
        }
      }
      const deps = [...new Set(body.dependsOn)];
      if (deps.length > 0) {
        const found = await tx
          .selectFrom('task')
          .select('id')
          .where('id', 'in', deps)
          .where('workspace_id', '=', actor.workspaceId)
          .where('room_id', '=', roomId)
          .forShare()
          .execute();
        if (found.length !== deps.length) {
          throw new KoinosError('validation_failed', 'A dependency is not a task of this room');
        }
      }
      let toolGrant: string[] | null = null;
      if (parent?.tool_grant) {
        const definition =
          assignee && assignee.kind !== 'user' && !plan
            ? await latestDefinition(tx, assignee.id)
            : undefined;
        const assigneeGrant = plan ? plan.toolGrant : definition?.tool_grant;
        toolGrant = assigneeGrant
          ? childGrant(undefined, parent.tool_grant, assigneeGrant)
          : parent.tool_grant;
      }
      const row = await tx
        .insertInto('task')
        .values({
          workspace_id: actor.workspaceId,
          room_id: roomId,
          requested_in_room_id: roomId,
          output_room_id: roomId,
          parent_task_id: parent?.id ?? null,
          depth,
          kind: body.kind,
          team: body.team ?? null,
          title: body.title,
          brief: body.brief,
          expected_result: body.expectedResult,
          completion_requires: body.completionRequires,
          created_by: actor.principalId,
          owner_principal_id: actor.principalId,
          assignee_principal_id: assignee?.id ?? null,
          reviewer_principal_id: body.reviewerId ?? null,
          status: assignee ? 'offered' : 'unassigned',
          jira_issue_key: body.jiraIssueKey ?? null,
          tool_grant: toolGrant,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      if (body.helper && helperId && plan) {
        await attachHelper(tx, {
          workspaceId: actor.workspaceId,
          principalId: helperId,
          task: row,
          plan,
          helper: body.helper,
          createdBy: actor.principalId,
        });
      }
      if (deps.length > 0) {
        await tx
          .insertInto('task_dependency')
          .values(deps.map((d) => ({ task_id: row.id, depends_on_task_id: d })))
          .execute();
      }
      await appendEvent(tx, {
        workspaceId: actor.workspaceId,
        roomId,
        kind: 'task.created',
        subjectKind: 'task',
        subjectId: row.id,
        actorPrincipalId: actor.principalId,
        realPrincipalId: actor.realPrincipalId,
        payload: { taskId: row.id, kind: row.kind, parentTaskId: row.parent_task_id, depth },
      });
      const settled = await offerTo(tx, row, whoOf(actor));
      return { status: 201, body: await buildTaskDto(tx, await reload(tx, settled.id)) };
    },
  );
}

export const reload = (tx: Tx, id: string): Promise<TaskRow> =>
  tx.selectFrom('task').selectAll().where('id', '=', id).executeTakeFirstOrThrow();

/** `POST /tasks/:id/assign` G: owner or lead, and the task's controller (both apply, ruling 2). */
export function assignTaskCommand(
  db: Db,
  actor: Actor,
  taskId: string,
  body: AssignTaskBody,
): Promise<CommandOutcome<TaskDto>> {
  return runCommand<TaskDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: ROUTES.assign,
      authorize: async (d) => {
        const task = await readableTask(d, actor, taskId);
        await assertOwnerOrLead(d, actor, task);
        assertTaskController(actor, task);
      },
      params: { id: taskId },
      body,
    },
    async (tx) => {
      const task = await lockTaskGeneration(tx, actor.workspaceId, taskId, body.controlGeneration);
      await requireReader(tx, actor.workspaceId, task.room_id, body.assigneeId, 'assignee');
      // 05 Task `recovering -> assign`: only with no live or unresolved attempt (INV-19).
      if (task.status === 'recovering' && (await hasLiveAttempt(tx, task.id))) {
        throw new KoinosError('conflict', 'The task still has a live attempt', {
          status: task.status,
        });
      }
      const offered = await setStatus(tx, task, 'assign', whoOf(actor), {
        set: { assignee_principal_id: body.assigneeId },
      });
      const settled = await offerTo(tx, offered, whoOf(actor));
      return { status: 200, body: await buildTaskDto(tx, await reload(tx, settled.id)) };
    },
  );
}

function assigneeCommand(
  route: typeof ROUTES.accept | typeof ROUTES.decline,
  run: (tx: Tx, task: TaskRow, who: Who, onBehalfOf: string | null) => Promise<TaskRow>,
) {
  /** The assignee, or (decline only) the person an external agent assignee acts for (S11c). */
  const resolveWho = async (
    db: Db | Tx,
    actor: Actor,
    task: TaskRow,
  ): Promise<{ who: Who; onBehalfOf: string | null }> => {
    if (task.assignee_principal_id === actor.principalId) {
      return { who: whoOf(actor), onBehalfOf: null };
    }
    if (
      route === ROUTES.decline &&
      task.assignee_principal_id &&
      (await actsForAssignee(db, actor, task))
    ) {
      // The actor stays the verified person; the agent is only named as who it was done for (INV-01).
      return { who: whoOf(actor), onBehalfOf: task.assignee_principal_id };
    }
    throw new KoinosError('forbidden', 'Only the assignee can do this');
  };
  return (
    db: Db,
    actor: Actor,
    taskId: string,
    body: TaskCommandBody,
  ): Promise<CommandOutcome<TaskDto>> =>
    runCommand<TaskDto>(
      db,
      {
        principalId: actor.principalId,
        commandKey: body.commandKey,
        routeId: route,
        authorize: async (d) => {
          await resolveWho(d, actor, await readableTask(d, actor, taskId));
        },
        params: { id: taskId },
        body,
      },
      async (tx) => {
        const task = await lockTask(tx, actor.workspaceId, taskId);
        const { who, onBehalfOf } = await resolveWho(tx, actor, task);
        const settled = await run(tx, task, who, onBehalfOf);
        return { status: 200, body: await buildTaskDto(tx, await reload(tx, settled.id)) };
      },
    );
}

/** `POST /tasks/:id/accept`: the person assignee takes an offered task; no attempt is created. */
export const acceptTaskCommand = assigneeCommand(ROUTES.accept, (tx, task, who) =>
  acceptTask(tx, task, who),
);

/**
 * `POST /tasks/:id/decline`: `offered → unassigned`; owner and lead get a P1. The assignee, or the
 * person an offered external agent acts for (the actor is that person; the event names the agent as `onBehalfOf`), may decline.
 */
export const declineTaskCommand = assigneeCommand(
  ROUTES.decline,
  async (tx, task, who, onBehalfOf) => {
    const next = await setStatus(tx, task, 'decline', who, {
      reason: 'declined',
      ...(onBehalfOf ? { payload: { onBehalfOf } } : {}),
      set: { assignee_principal_id: null },
    });
    const lead = await tx
      .selectFrom('room')
      .select('lead_principal_id')
      .where('id', '=', task.room_id)
      .executeTakeFirst();
    const told = new Set([
      task.owner_principal_id,
      ...(lead?.lead_principal_id ? [lead.lead_principal_id] : []),
    ]);
    for (const id of told) {
      await notifyTask(
        tx,
        task,
        id,
        1,
        'task.declined',
        `task:${task.id}:declined:${next.version}`,
      );
    }
    return next;
  },
);

/** `PATCH /tasks/:id` G: owner or lead and the controller; `version` is checked in the same statement. */
export function updateTaskCommand(
  db: Db,
  actor: Actor,
  taskId: string,
  body: UpdateTaskBody,
): Promise<CommandOutcome<TaskDto>> {
  return runCommand<TaskDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: ROUTES.update,
      authorize: async (d) => {
        const task = await readableTask(d, actor, taskId);
        await assertOwnerOrLead(d, actor, task);
        assertTaskController(actor, task);
      },
      params: { id: taskId },
      body,
    },
    async (tx) => {
      const task = await lockTaskGeneration(tx, actor.workspaceId, taskId, body.controlGeneration);
      if (['done', 'cancelled', 'failed'].includes(task.status)) {
        throw new KoinosError('conflict', 'A finished task cannot be edited', {
          status: task.status,
        });
      }
      if (body.reviewerId) {
        const reviewer = await requireReader(
          tx,
          actor.workspaceId,
          task.room_id,
          body.reviewerId,
          'reviewer',
        );
        if (reviewer.kind !== 'user')
          throw new KoinosError('validation_failed', 'A reviewer is a person');
      }
      const changes = {
        ...(body.title !== undefined ? { title: body.title } : {}),
        ...(body.brief !== undefined ? { brief: body.brief } : {}),
        ...(body.expectedResult !== undefined ? { expected_result: body.expectedResult } : {}),
        ...(body.reviewerId !== undefined ? { reviewer_principal_id: body.reviewerId } : {}),
      };
      const updated = await tx
        .updateTable('task')
        .set({ ...changes, version: sql<number>`version + 1`, updated_at: new Date() })
        .where('id', '=', taskId)
        .where('version', '=', body.version)
        .returningAll()
        .executeTakeFirst();
      if (!updated) {
        throw new KoinosError('conflict', 'The task changed; reload and retry', {
          version: task.version,
        });
      }
      await appendEvent(tx, {
        workspaceId: actor.workspaceId,
        roomId: task.room_id,
        kind: 'task.updated',
        subjectKind: 'task',
        subjectId: taskId,
        actorPrincipalId: actor.principalId,
        realPrincipalId: actor.realPrincipalId,
        payload: { taskId, fields: Object.keys(changes) },
      });
      return { status: 200, body: await buildTaskDto(tx, updated) };
    },
  );
}

function ownerCommand(route: typeof ROUTES.cancel | typeof ROUTES.fail, event: 'cancel' | 'fail') {
  return (
    db: Db,
    actor: Actor,
    taskId: string,
    body: TaskCommandBody,
  ): Promise<CommandOutcome<TaskDto>> =>
    runCommand<TaskDto>(
      db,
      {
        principalId: actor.principalId,
        commandKey: body.commandKey,
        routeId: route,
        authorize: async (d) => {
          const task = await readableTask(d, actor, taskId);
          if (task.owner_principal_id !== actor.principalId) {
            throw new KoinosError('forbidden', 'Only the task owner can do this');
          }
        },
        params: { id: taskId },
        body,
      },
      async (tx) => {
        await lockAskerOfAsk(tx, actor.workspaceId, taskId);
        const task = await lockTask(tx, actor.workspaceId, taskId);
        const next = await setStatus(tx, task, event, whoOf(actor));
        // 05 Task `cancel` / `fail`: a live attempt is stopped; a late report is refused (task closed).
        await stopLiveAttemptOnClose(tx, next, whoOf(actor));
        await notifyDependencyEnded(tx, next, event === 'cancel' ? 'cancelled' : 'failed');
        await onAskEndedUnanswered(tx, next);
        return { status: 200, body: await buildTaskDto(tx, next) };
      },
    );
}

/** `POST /tasks/:id/cancel`: any non-terminal task, by its owner. */
export const cancelTaskCommand = ownerCommand(ROUTES.cancel, 'cancel');
/** `POST /tasks/:id/fail`: `active` or `recovering`, by its owner. */
export const failTaskCommand = ownerCommand(ROUTES.fail, 'fail');

export { loadPrincipal };
