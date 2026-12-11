import type { PrincipalKind, TaskStatus } from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import { sql } from 'kysely';
import { decideRoomAccess } from '../authz/access.js';
import { roomReaders } from '../authz/audience.js';
import { loadRoomFacts } from '../authz/load.js';
import { routeTaskLifecycle, type TaskLifecycleEvent } from '../chat/router.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { writeNotification } from '../notifications/write.js';
import { createAttemptRun } from '../runs/create.js';
import { canStartAttempt, startInternalAttempt } from './attempt-start.js';
import { lockTask, type TaskRow } from './guard.js';
import { retireHelperOnTaskChange } from './helpers.js';
import { nextStatus, type TaskEvent } from './rules.js';

/** Who a transition is attributed to. */
export interface Who {
  principalId: string;
  realPrincipalId: string;
}

export interface Principal {
  id: string;
  kind: PrincipalKind;
}

export async function loadPrincipal(
  db: Db | Tx,
  workspaceId: string,
  id: string,
): Promise<Principal | null> {
  const row = await db
    .selectFrom('principal')
    .select(['id', 'kind'])
    .where('id', '=', id)
    .where('workspace_id', '=', workspaceId)
    .where('status', '=', 'active')
    .executeTakeFirst();
  return row ? { id: row.id, kind: row.kind as PrincipalKind } : null;
}

export async function latestDefinition(db: Db | Tx, principalId: string) {
  return db
    .selectFrom('agent_definition')
    .select(['id', 'accepts', 'team', 'tool_grant', 'scope', 'task_id'])
    .where('principal_id', '=', principalId)
    .orderBy('version', 'desc')
    .limit(1)
    .executeTakeFirst();
}

/**
 * An assignee or reviewer must exist and be able to read the task's room, else
 * `validation_failed` (ruling 8 on #24).
 */
export async function requireReader(
  tx: Db | Tx,
  workspaceId: string,
  roomId: string,
  principalId: string,
  what: string,
): Promise<Principal> {
  const principal = await loadPrincipal(tx, workspaceId, principalId);
  const readers = (await roomReaders(tx, [roomId])).get(roomId);
  if (!principal || !readers?.has(principalId)) {
    throw new KoinosError('validation_failed', `The ${what} cannot read this room`);
  }
  return principal;
}

export interface StatusChange {
  reason?: string;
  payload?: Record<string, unknown>;
  set?: Partial<{
    assignee_principal_id: string | null;
    waiting_kind: 'input' | 'dependency' | null;
    waiting_on_principal_id: string | null;
    waiting_message_id: string | null;
    result: string | null;
    outcome: string | null;
  }>;
}

/** Applies one 05 transition: guard, row update (version + 1) and `task.status_changed`, in `tx`. */
export async function setStatus(
  tx: Tx,
  task: TaskRow,
  event: TaskEvent,
  who: Who,
  change: StatusChange = {},
): Promise<TaskRow> {
  const to = nextStatus(task.status as TaskStatus, event);
  const updated = await tx
    .updateTable('task')
    .set({
      status: to,
      waiting_kind: null,
      waiting_on_principal_id: null,
      waiting_message_id: null,
      ...change.set,
      version: sql<number>`version + 1`,
      updated_at: new Date(),
    })
    .where('id', '=', task.id)
    .returningAll()
    .executeTakeFirstOrThrow();
  await appendEvent(tx, {
    workspaceId: task.workspace_id,
    roomId: task.room_id,
    kind: 'task.status_changed',
    subjectKind: 'task',
    subjectId: task.id,
    actorPrincipalId: who.principalId,
    realPrincipalId: who.realPrincipalId,
    payload: {
      from: task.status,
      to,
      event,
      ...(change.reason ? { reason: change.reason } : {}),
      ...change.payload,
    },
  });
  // INV-31: a helper ends in the transaction that ends its task or hands it to another principal.
  await retireHelperOnTaskChange(tx, task, updated, who);
  return updated;
}

export async function notifyTask(
  tx: Tx,
  task: TaskRow,
  principalId: string,
  priority: 1 | 2,
  kind: string,
  dedupeKey: string,
): Promise<void> {
  await writeNotification(tx, {
    workspaceId: task.workspace_id,
    principalId,
    priority,
    kind,
    roomId: task.room_id,
    subjectKind: 'task',
    subjectId: task.id,
    dedupeKey,
  });
}

async function leadOf(tx: Db | Tx, roomId: string): Promise<string | null> {
  const room = await tx
    .selectFrom('room')
    .select('lead_principal_id')
    .where('id', '=', roomId)
    .executeTakeFirst();
  return room?.lead_principal_id ?? null;
}

/** Dependencies of `taskId` that are not `done`. A cancelled or failed one keeps the waiter waiting. */
export async function openDependencyCount(tx: Db | Tx, taskId: string): Promise<number> {
  const rows = await tx
    .selectFrom('task_dependency as d')
    .innerJoin('task as t', 't.id', 'd.depends_on_task_id')
    .select('t.id')
    .where('d.task_id', '=', taskId)
    .where('t.status', '<>', 'done')
    .execute();
  return rows.length;
}

/**
 * R4 activation (INV-09): an internal agent assignee gets an attempt: a run on the live current
 * attempt, else a new attempt (`startInternalAttempt`). A person assignee gets a P2 for every
 * trigger but their own accept.
 */
export async function activate(
  tx: Tx,
  task: TaskRow,
  trigger: TaskLifecycleEvent,
  who: Who,
): Promise<void> {
  if (!task.assignee_principal_id) return;
  const assignee = await loadPrincipal(tx, task.workspace_id, task.assignee_principal_id);
  const activations = routeTaskLifecycle(trigger, assignee);
  if (activations.length === 0) {
    if (assignee?.kind === 'user' && trigger !== 'accept') {
      await notifyTask(
        tx,
        task,
        assignee.id,
        2,
        'task.active',
        `task:${task.id}:active:${task.version}`,
      );
    }
    return;
  }
  // A live current attempt (the task waited, 05 Run outcomes row 1) gets a new run; else a new attempt.
  const live = await tx
    .selectFrom('attempt')
    .select('attempt_no')
    .where('task_id', '=', task.id)
    .where('attempt_no', '=', task.current_attempt_no)
    .where('state', 'in', ['starting', 'running'])
    .executeTakeFirst();
  if (live) await createAttemptRun(tx, task, live.attempt_no);
  else if (await canStartAttempt(tx, { kind: 'task', id: task.id })) {
    // A pending transfer freezes new attempts; `resumeFrozenWork` starts this one later (#36 Q5).
    await startInternalAttempt(tx, task, who.principalId);
  }
}

/** `offered → active`; with an open dependency it goes on to `waiting(dependency)` (ruling 7a). */
export async function acceptTask(tx: Tx, task: TaskRow, who: Who): Promise<TaskRow> {
  const active = await setStatus(tx, task, 'accept', who);
  if ((await openDependencyCount(tx, task.id)) > 0) {
    return setStatus(tx, active, 'wait', who, {
      set: { waiting_kind: 'dependency', waiting_on_principal_id: null },
      reason: 'dependency',
    });
  }
  await activate(tx, active, 'accept', who);
  return active;
}

/**
 * Suitability (01, D24): the kind is accepted, the agent has `direct` access to the task's room, and
 * the teams match when both are set. Returns why it is not, or null.
 */
export async function unsuitableReason(
  tx: Db | Tx,
  agentId: string,
  definition: {
    accepts: readonly string[];
    team: string | null;
    scope?: string;
    task_id?: string | null;
  },
  task: { id?: string; kind: string; team: string | null; workspace_id: string; room_id: string },
): Promise<'kind' | 'team' | 'not_member' | 'helper' | null> {
  if (!definition.accepts.includes(task.kind)) return 'kind';
  // D24: a helper is suitable only for its own task.
  if (definition.scope === 'task' && definition.task_id !== task.id) return 'helper';
  const loaded = await loadRoomFacts(tx, task.workspace_id, agentId, task.room_id);
  if (!loaded || decideRoomAccess(loaded.facts).access !== 'direct') return 'not_member';
  if (task.team !== null && definition.team !== null && definition.team !== task.team)
    return 'team';
  return null;
}

/**
 * The acceptance check after an offer (05 Task, D05). A person or an external agent stays `offered`
 * (the person is notified, P2). An internal agent that is unsuitable sends the task to `unassigned`
 * with P1 to owner and lead and the reason in the event; a suitable one accepts at once.
 */
export async function offerTo(tx: Tx, task: TaskRow, who: Who): Promise<TaskRow> {
  if (!task.assignee_principal_id) return task;
  const assignee = await loadPrincipal(tx, task.workspace_id, task.assignee_principal_id);
  if (!assignee) throw new KoinosError('validation_failed', 'The assignee is not available');
  if (assignee.kind === 'user') {
    await notifyTask(
      tx,
      task,
      assignee.id,
      2,
      'task.offered',
      `task:${task.id}:offered:${assignee.id}:${task.version}`,
    );
    return task;
  }
  if (assignee.kind === 'external_agent') {
    // Ruling 9 on #46: the offer goes to the person the agent acts for (P2); the agent claims it.
    const row = await tx
      .selectFrom('principal')
      .select('acts_for_principal_id')
      .where('id', '=', assignee.id)
      .executeTakeFirst();
    if (row?.acts_for_principal_id) {
      await notifyTask(
        tx,
        task,
        row.acts_for_principal_id,
        2,
        'task.offered',
        `task:${task.id}:offered:${assignee.id}:${task.version}`,
      );
    }
    return task;
  }
  const definition = await latestDefinition(tx, assignee.id);
  const mismatch = definition ? await unsuitableReason(tx, assignee.id, definition, task) : 'kind';
  if (mismatch) {
    const next = await setStatus(tx, task, 'unsuitable', who, {
      reason: 'unsuitable',
      payload: { agentId: assignee.id, kind: task.kind, team: task.team, mismatch },
      set: { assignee_principal_id: null },
    });
    const lead = await leadOf(tx, task.room_id);
    for (const id of new Set([task.owner_principal_id, ...(lead ? [lead] : [])])) {
      await notifyTask(
        tx,
        task,
        id,
        1,
        'task.unsuitable',
        `task:${task.id}:unsuitable:${next.version}`,
      );
    }
    return next;
  }
  return acceptTask(tx, task, who);
}

/** A dependency reached `done`: wake every waiter with no open dependency left (ruling 7d, R4). */
export async function wakeDependents(tx: Tx, doneTaskId: string, who: Who): Promise<void> {
  const waiters = await tx
    .selectFrom('task_dependency as d')
    .innerJoin('task as t', 't.id', 'd.task_id')
    .select(['t.id', 't.workspace_id'])
    .where('d.depends_on_task_id', '=', doneTaskId)
    .where('t.status', '=', 'waiting')
    .where('t.waiting_kind', '=', 'dependency')
    .orderBy('t.id')
    .execute();
  for (const w of waiters) await wakeIfClear(tx, w.workspace_id, w.id, who);
  const done = await tx
    .selectFrom('task')
    .select(['workspace_id', 'parent_task_id'])
    .where('id', '=', doneTaskId)
    .executeTakeFirst();
  if (done?.parent_task_id) await wakeIfClear(tx, done.workspace_id, done.parent_task_id, who);
}

/** Children of `taskId` that are not finished (a `waiting` parent waits for them, ruling 7c). */
export async function openChildCount(tx: Db | Tx, taskId: string): Promise<number> {
  const rows = await tx
    .selectFrom('task')
    .select('id')
    .where('parent_task_id', '=', taskId)
    .where('status', '<>', 'done')
    .execute();
  return rows.length;
}

/**
 * Asks `taskId` made that are still open (ruling 7 on #45): not cancelled or failed, and with no
 * publication beyond `pending`. The asker keeps waiting for them (08 �3 step 6).
 */
export async function openAskCount(tx: Db | Tx, taskId: string): Promise<number> {
  const rows = await tx
    .selectFrom('task as a')
    .select('a.id')
    .where('a.asked_from_task_id', '=', taskId)
    .where('a.status', 'not in', ['cancelled', 'failed'])
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('publication as p')
            .select('p.id')
            .whereRef('p.task_id', '=', 'a.id')
            .where('p.state', '<>', 'pending'),
        ),
      ),
    )
    .execute();
  return rows.length;
}

/** Whether a waiting task has anything left to wait for: dependencies, children or asks. */
export async function hasOpenWork(tx: Db | Tx, taskId: string): Promise<boolean> {
  return (
    (await openDependencyCount(tx, taskId)) +
      (await openChildCount(tx, taskId)) +
      (await openAskCount(tx, taskId)) >
    0
  );
}

/** Wakes a task waiting on dependencies or children once none is open (R4, ruling 7d). */
async function wakeIfClear(tx: Tx, workspaceId: string, taskId: string, who: Who): Promise<void> {
  const task = await lockTask(tx, workspaceId, taskId);
  if (task.status !== 'waiting' || task.waiting_kind !== 'dependency') return;
  if (await hasOpenWork(tx, task.id)) return;
  const active = await setStatus(tx, task, 'wake', who, { reason: 'dependency_done' });
  await activate(tx, active, 'dependency_done', who);
}

/** A dependency ended `cancelled` or `failed`: its dependents stay waiting; their owners get a P1. */
export async function notifyDependencyEnded(
  tx: Tx,
  ended: TaskRow,
  status: 'cancelled' | 'failed',
): Promise<void> {
  const waiters = await tx
    .selectFrom('task_dependency as d')
    .innerJoin('task as t', 't.id', 'd.task_id')
    .selectAll('t')
    .where('d.depends_on_task_id', '=', ended.id)
    .where('t.status', 'not in', ['done', 'cancelled', 'failed'])
    .execute();
  for (const w of waiters) {
    await notifyTask(
      tx,
      w,
      w.owner_principal_id,
      1,
      `task.dependency_${status}`,
      `task:${w.id}:dependency:${ended.id}:${status}`,
    );
  }
  // A child that ends cancelled or failed leaves its parent waiting, with a P1 to the parent's owner.
  if (ended.parent_task_id) {
    const parent = await tx
      .selectFrom('task')
      .selectAll()
      .where('id', '=', ended.parent_task_id)
      .executeTakeFirst();
    if (parent && !['done', 'cancelled', 'failed'].includes(parent.status)) {
      await notifyTask(
        tx,
        parent,
        parent.owner_principal_id,
        1,
        `task.child_${status}`,
        `task:${parent.id}:child:${ended.id}:${status}`,
      );
    }
  }
}
