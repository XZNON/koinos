import type { AttemptDto, RestartTaskBody, StopTaskBody, TaskDto } from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { canStartAttempt, startInternalAttempt } from './attempt-start.js';
import { requestAttemptStop } from './attempt-stop.js';
import { readableTask, reload, whoOf } from './commands.js';
import { assertMayStop, assertTaskController, lockTaskGeneration, type TaskRow } from './guard.js';
import { loadPrincipal, setStatus, type Who } from './lifecycle.js';
import { attemptDtos, buildTaskDto } from './read.js';
import { hasLiveAttempt } from './recovery.js';

/**
 * 05 Task `recovering → restart` by a person or the room master, in the caller's transaction (the
 * task is locked by the caller): no live or `unresolved` attempt (INV-19), an internal agent
 * assignee, and `canStartAttempt` (a pending handoff makes it `conflict`, #36 Q5). A new attempt
 * copies the checkpoint, `direction` goes to its `notes`, and `restart_count` is unchanged: only the
 * automatic restart uses it up (ruling 1 on #35). Returns the task afterwards.
 */
export async function restartTaskInTx(
  tx: Tx,
  task: TaskRow,
  who: Who,
  direction?: string,
): Promise<TaskRow> {
  if (task.status !== 'recovering') {
    throw new KoinosError('conflict', `A ${task.status} task cannot restart`, {
      status: task.status,
    });
  }
  if (await hasLiveAttempt(tx, task.id)) {
    throw new KoinosError('conflict', 'The task still has a live or unresolved attempt');
  }
  const assignee = task.assignee_principal_id
    ? await loadPrincipal(tx, task.workspace_id, task.assignee_principal_id)
    : null;
  if (assignee?.kind !== 'agent') {
    throw new KoinosError('conflict', 'Only a task with an internal agent assignee can restart');
  }
  if (!(await canStartAttempt(tx, { kind: 'task', id: task.id }))) {
    throw new KoinosError('conflict', 'A handoff is pending on this task; retry when it settles');
  }
  const active = await setStatus(tx, task, 'restart', who, {
    reason: 'explicit',
    payload: { attemptNo: task.current_attempt_no, directed: direction !== undefined },
  });
  await startInternalAttempt(tx, active, who.principalId, direction ? { direction } : {});
  return reload(tx, task.id);
}

/**
 * `POST /tasks/:id/stop` (05 Attempt `stop`, Q-03): the task's controller or the room master stops
 * the current attempt; `fenced` when `attemptNo` is not current. 202 with the attempt, which is
 * `stopping` until the supervisor confirms the exit (or already `ended(stopped)` with no process).
 */
export function stopTaskCommand(
  db: Db,
  actor: Actor,
  taskId: string,
  body: StopTaskBody,
): Promise<CommandOutcome<AttemptDto>> {
  return runCommand<AttemptDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: 'POST /tasks/:id/stop',
      authorize: async (d) => {
        const task = await readableTask(d, actor, taskId);
        await assertMayStop(d, actor, task);
      },
      params: { id: taskId },
      body,
    },
    async (tx) => {
      await requestAttemptStop(tx, actor.workspaceId, taskId, body.attemptNo, whoOf(actor));
      const attempt = (await attemptDtos(tx, taskId)).find((a) => a.attemptNo === body.attemptNo);
      if (!attempt) throw new KoinosError('fenced', 'This attempt is no longer the current one');
      return { status: 202, body: attempt };
    },
  );
}

/** `POST /tasks/:id/restart` G: the task's controller; see `restartTaskInTx`. */
export function restartTaskCommand(
  db: Db,
  actor: Actor,
  taskId: string,
  body: RestartTaskBody,
): Promise<CommandOutcome<TaskDto>> {
  return runCommand<TaskDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: 'POST /tasks/:id/restart',
      authorize: async (d) => {
        const task = await readableTask(d, actor, taskId);
        assertTaskController(actor, task);
      },
      params: { id: taskId },
      body,
    },
    async (tx) => {
      const task = await lockTaskGeneration(tx, actor.workspaceId, taskId, body.controlGeneration);
      const next = await restartTaskInTx(tx, task, whoOf(actor), body.direction);
      return { status: 200, body: await buildTaskDto(tx, next) };
    },
  );
}
