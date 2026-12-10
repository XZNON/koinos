import type { ReportBody, ReviewBody, TaskDto } from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { recordReport } from './attempt-end.js';
import { readableTask, reload, whoOf } from './commands.js';
import { lockTask, type TaskRow } from './guard.js';
import { assigneeIsExternal } from './attempt-start.js';
import { activate, notifyTask, offerTo, setStatus, wakeDependents } from './lifecycle.js';
import { buildTaskDto } from './read.js';

const ROUTES = {
  report: 'POST /tasks/:id/report',
  accept: 'POST /tasks/:id/accept-result',
  revise: 'POST /tasks/:id/request-revision',
} as const;

/**
 * `POST /tasks/:id/report`: the person assignee reports (05 Task `report`, person). The task must be
 * `active` with no live attempt; it goes to `review` or `done`, the result event is written in
 * `output_room_id` and the reviewer (else the owner) gets a P2.
 */
export function reportTaskCommand(
  db: Db,
  actor: Actor,
  taskId: string,
  body: ReportBody,
): Promise<CommandOutcome<TaskDto>> {
  return runCommand<TaskDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: ROUTES.report,
      authorize: async (d) => {
        const task = await readableTask(d, actor, taskId);
        if (task.assignee_principal_id !== actor.principalId) {
          throw new KoinosError('forbidden', 'Only the assignee can report');
        }
      },
      params: { id: taskId },
      body,
    },
    async (tx) => {
      const task = await lockTask(tx, actor.workspaceId, taskId);
      if (task.assignee_principal_id !== actor.principalId) {
        throw new KoinosError('forbidden', 'Only the assignee can report');
      }
      if (task.status !== 'active') {
        throw new KoinosError('conflict', `A ${task.status} task cannot be reported`, {
          status: task.status,
        });
      }
      const live = await tx
        .selectFrom('attempt')
        .select('attempt_no')
        .where('task_id', '=', task.id)
        .where('state', 'in', ['starting', 'running', 'unresolved'])
        .executeTakeFirst();
      if (live) throw new KoinosError('conflict', 'The task has a live attempt');
      const done = await recordReport(
        tx,
        task,
        whoOf(actor),
        {
          summary: body.summary,
          ...(body.outcome ? { outcome: body.outcome } : {}),
          ...(body.details ? { details: body.details } : {}),
          evidenceRefs: body.evidenceRefs,
          citedDecisionRevisionIds: body.citedDecisionRevisionIds,
        },
        null,
      );
      return { status: 200, body: await buildTaskDto(tx, await reload(tx, done.id)) };
    },
  );
}

/** Only the reviewer decides; with no reviewer the owner does (ruling 9 on #24). */
const mayReview = (task: TaskRow, actor: Actor): boolean =>
  (task.reviewer_principal_id ?? task.owner_principal_id) === actor.principalId;

function reviewCommand(
  route: typeof ROUTES.accept | typeof ROUTES.revise,
  decide: (tx: Tx, task: TaskRow, actor: Actor) => Promise<TaskRow>,
) {
  return (
    db: Db,
    actor: Actor,
    taskId: string,
    body: ReviewBody,
  ): Promise<CommandOutcome<TaskDto>> =>
    runCommand<TaskDto>(
      db,
      {
        principalId: actor.principalId,
        commandKey: body.commandKey,
        routeId: route,
        authorize: async (d) => {
          const task = await readableTask(d, actor, taskId);
          if (!mayReview(task, actor)) {
            throw new KoinosError('forbidden', 'Only the reviewer can decide the result');
          }
        },
        params: { id: taskId },
        body,
      },
      async (tx) => {
        const task = await lockTask(tx, actor.workspaceId, taskId);
        if (!mayReview(task, actor)) {
          throw new KoinosError('forbidden', 'Only the reviewer can decide the result');
        }
        const next = await decide(tx, task, actor);
        await appendEvent(tx, {
          workspaceId: task.workspace_id,
          roomId: task.room_id,
          kind: 'task.reviewed',
          subjectKind: 'task',
          subjectId: task.id,
          actorPrincipalId: actor.principalId,
          realPrincipalId: actor.realPrincipalId,
          payload: {
            taskId: task.id,
            decision: route === ROUTES.accept ? 'accepted' : 'revision_requested',
            note: body.note ?? null,
          },
        });
        return { status: 200, body: await buildTaskDto(tx, await reload(tx, next.id)) };
      },
    );
}

/** `POST /tasks/:id/accept-result`: `review → done`, dependents wake, the requester gets a P2. */
export const acceptResultCommand = reviewCommand(ROUTES.accept, async (tx, task, actor) => {
  const next = await setStatus(tx, task, 'accept_result', whoOf(actor));
  if (task.owner_principal_id !== actor.principalId) {
    await notifyTask(
      tx,
      task,
      task.owner_principal_id,
      2,
      'task.result_accepted',
      `task:${task.id}:accepted`,
    );
  }
  await wakeDependents(tx, task.id, whoOf(actor));
  return next;
});

/** `POST /tasks/:id/request-revision`: `review → active`; an internal assignee gets a new attempt (R4). */
export const requestRevisionCommand = reviewCommand(ROUTES.revise, async (tx, task, actor) => {
  // An external agent runs no internal attempt: the revision is offered to it again (P2 to its
  // person, then the usual offer paths: it claims, declines, or the owner reassigns).
  if (await assigneeIsExternal(tx, task)) {
    const offered = await setStatus(tx, task, 'reoffer', whoOf(actor), { reason: 'revision' });
    return offerTo(tx, offered, whoOf(actor));
  }
  const next = await setStatus(tx, task, 'request_revision', whoOf(actor));
  await activate(tx, next, 'request_revision', whoOf(actor));
  return next;
});
