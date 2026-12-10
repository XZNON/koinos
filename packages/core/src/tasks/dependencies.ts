import type { DependencyBody, TaskDto, TaskGuardedBody } from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import { sql } from 'kysely';
import type { Actor } from '../authz/actor.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { readableTask, reload, whoOf } from './commands.js';
import {
  assertOwnerOrLead,
  assertTaskController,
  lockTaskGeneration,
  type TaskRow,
} from './guard.js';
import { activate, openDependencyCount, setStatus } from './lifecycle.js';
import { buildTaskDto } from './read.js';

const ROUTES = {
  add: 'POST /tasks/:id/dependencies',
  remove: 'DELETE /tasks/:id/dependencies/:depId',
} as const;
const FINISHED = ['done', 'cancelled', 'failed'];

/** Owner or lead and the task's controller (both apply, ruling 2 on #24). */
async function authorizeEdit(db: Db, actor: Actor, taskId: string): Promise<void> {
  const task = await readableTask(db, actor, taskId);
  await assertOwnerOrLead(db, actor, task);
  assertTaskController(actor, task);
}

async function liveAttempt(tx: Tx, task: TaskRow): Promise<boolean> {
  const row = await tx
    .selectFrom('attempt')
    .select('attempt_no')
    .where('task_id', '=', task.id)
    .where('attempt_no', '=', task.current_attempt_no)
    .where('state', 'in', ['starting', 'running', 'unresolved'])
    .executeTakeFirst();
  return row !== undefined;
}

/**
 * `POST /tasks/:id/dependencies` G. Same room only (ruling 8). The cycle check walks the existing
 * edges with a recursive CTE under a per-workspace advisory lock, so two opposite edges added at
 * the same time cannot both win. An `active` task with no live attempt and an open dependency goes
 * to `waiting(dependency)` (ruling 7b).
 */
export function addDependencyCommand(
  db: Db,
  actor: Actor,
  taskId: string,
  body: DependencyBody,
): Promise<CommandOutcome<TaskDto>> {
  return runCommand<TaskDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: ROUTES.add,
      authorize: (d) => authorizeEdit(d, actor, taskId),
      params: { id: taskId },
      body,
    },
    async (tx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`task-deps:${actor.workspaceId}`}, 0))`.execute(
        tx,
      );
      // The dependency row is share-locked first (before the waiter's), so a concurrent `done` of
      // it commits before we count open dependencies: no lost wakeup, and no lock-order cycle with
      // the finisher, which holds the dependency and then locks its waiters.
      const dep = await tx
        .selectFrom('task')
        .select(['id', 'room_id'])
        .where('id', '=', body.dependsOnTaskId)
        .where('workspace_id', '=', actor.workspaceId)
        .forShare()
        .executeTakeFirst();
      const task = await lockTaskGeneration(tx, actor.workspaceId, taskId, body.controlGeneration);
      if (FINISHED.includes(task.status)) {
        throw new KoinosError('conflict', 'A finished task cannot take a dependency', {
          status: task.status,
        });
      }
      if (!dep || dep.room_id !== task.room_id) {
        throw new KoinosError('validation_failed', 'A dependency must be a task of the same room');
      }
      if (dep.id === task.id) throw new KoinosError('conflict', 'A task cannot depend on itself');
      const cycle = await sql<{ found: boolean }>`
        WITH RECURSIVE reach(id) AS (
          SELECT depends_on_task_id FROM task_dependency WHERE task_id = ${dep.id}
          UNION
          SELECT d.depends_on_task_id FROM task_dependency d JOIN reach r ON d.task_id = r.id
        )
        SELECT EXISTS (SELECT 1 FROM reach WHERE id = ${task.id}) AS found`.execute(tx);
      if (cycle.rows[0]?.found) {
        throw new KoinosError('conflict', 'This dependency would make a cycle');
      }
      await tx
        .insertInto('task_dependency')
        .values({ task_id: task.id, depends_on_task_id: dep.id })
        .onConflict((oc) => oc.doNothing())
        .execute();
      await appendEvent(tx, {
        workspaceId: task.workspace_id,
        roomId: task.room_id,
        kind: 'task.dependency_added',
        subjectKind: 'task',
        subjectId: task.id,
        actorPrincipalId: actor.principalId,
        realPrincipalId: actor.realPrincipalId,
        payload: { taskId: task.id, dependsOnTaskId: dep.id },
      });
      let current = task;
      if (
        task.status === 'active' &&
        !(await liveAttempt(tx, task)) &&
        (await openDependencyCount(tx, task.id)) > 0
      ) {
        current = await setStatus(tx, task, 'wait', whoOf(actor), {
          set: { waiting_kind: 'dependency', waiting_on_principal_id: null },
          reason: 'dependency',
        });
      }
      return { status: 200, body: await buildTaskDto(tx, await reload(tx, current.id)) };
    },
  );
}

/** `DELETE /tasks/:id/dependencies/:depId` G: removing the last open one wakes the task (ruling 7d). */
export function removeDependencyCommand(
  db: Db,
  actor: Actor,
  taskId: string,
  dependsOnTaskId: string,
  body: TaskGuardedBody,
): Promise<CommandOutcome<TaskDto>> {
  return runCommand<TaskDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: ROUTES.remove,
      authorize: (d) => authorizeEdit(d, actor, taskId),
      params: { id: taskId, depId: dependsOnTaskId },
      body,
    },
    async (tx) => {
      const task = await lockTaskGeneration(tx, actor.workspaceId, taskId, body.controlGeneration);
      const removed = await tx
        .deleteFrom('task_dependency')
        .where('task_id', '=', task.id)
        .where('depends_on_task_id', '=', dependsOnTaskId)
        .returning('depends_on_task_id')
        .execute();
      if (removed.length === 0) throw new KoinosError('not_found', 'Not found');
      await appendEvent(tx, {
        workspaceId: task.workspace_id,
        roomId: task.room_id,
        kind: 'task.dependency_removed',
        subjectKind: 'task',
        subjectId: task.id,
        actorPrincipalId: actor.principalId,
        realPrincipalId: actor.realPrincipalId,
        payload: { taskId: task.id, dependsOnTaskId },
      });
      let current = task;
      if (
        task.status === 'waiting' &&
        task.waiting_kind === 'dependency' &&
        (await openDependencyCount(tx, task.id)) === 0
      ) {
        current = await setStatus(tx, task, 'wake', whoOf(actor), { reason: 'dependency_removed' });
        await activate(tx, current, 'dependency_done', whoOf(actor));
      }
      return { status: 200, body: await buildTaskDto(tx, await reload(tx, current.id)) };
    },
  );
}
