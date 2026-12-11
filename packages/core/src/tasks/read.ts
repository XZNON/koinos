import { actsForAssignee } from './agent-offer.js';
import {
  TaskKind,
  TaskStatus,
  type AttemptDto,
  UnsuitableReason,
  type QueuedFor,
  type StaleBasisDto,
  type TaskDto,
  type TaskSummaryDto,
  type TaskViewerCan,
} from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import { sql } from 'kysely';
import type { Actor } from '../authz/actor.js';
import { KoinosError } from '../errors.js';
import { authorizeRoom } from '../places/rooms.js';
import { controllerOf } from '../sends/guards.js';
import { openHandoffFor } from '../handoffs/read.js';
import { staleBasisOf } from '../decisions/read.js';
import { principalRefs } from '../places/principals.js';
import { canApply } from './rules.js';
import { isOwnerOrLead, mayStop, taskController, type TaskRow } from './guard.js';
import { canStartAttempt } from './attempt-start.js';

type Reader = Db | Tx;

export async function summaries(
  db: Reader,
  workspaceId: string,
  rows: readonly TaskRow[],
): Promise<TaskSummaryDto[]> {
  const refs = await principalRefs(
    db,
    workspaceId,
    rows.flatMap((r) => [
      r.owner_principal_id,
      ...(r.assignee_principal_id ? [r.assignee_principal_id] : []),
    ]),
  );
  return rows.map((r) => {
    const owner = refs.get(r.owner_principal_id);
    if (!owner) throw new KoinosError('internal', 'Task owner is missing');
    return {
      id: r.id,
      roomId: r.room_id,
      title: r.title,
      kind: TaskKind.parse(r.kind),
      status: TaskStatus.parse(r.status),
      owner,
      assignee: r.assignee_principal_id ? (refs.get(r.assignee_principal_id) ?? null) : null,
      reviewerId: r.reviewer_principal_id,
      parentTaskId: r.parent_task_id,
      updatedAt: r.updated_at.toISOString(),
    };
  });
}

/** "Queued for <lead>" (ruling 5 on #24): derived from the last unsuitable status event, no column. */
async function queuedFor(db: Reader, task: TaskRow): Promise<QueuedFor | null> {
  if (task.status !== 'unassigned') return null;
  const last = await db
    .selectFrom('event')
    .select('payload')
    .where('room_id', '=', task.room_id)
    .where('subject_id', '=', task.id)
    .where('kind', '=', 'task.status_changed')
    .orderBy('seq', 'desc')
    .limit(1)
    .executeTakeFirst();
  const p = last?.payload as
    | { reason?: string; agentId?: string; kind?: string; team?: string | null; mismatch?: string }
    | undefined;
  if (p?.reason !== 'unsuitable' || !p.agentId) return null;
  const room = await db
    .selectFrom('room')
    .select('lead_principal_id')
    .where('id', '=', task.room_id)
    .executeTakeFirst();
  const who = room?.lead_principal_id ?? task.owner_principal_id;
  const refs = await principalRefs(db, task.workspace_id, [who, p.agentId]);
  const agent = refs.get(p.agentId);
  if (!agent) return null;
  return {
    principal: refs.get(who) ?? null,
    agent,
    kind: TaskKind.parse(p.kind ?? task.kind),
    team: p.team ?? null,
    reason: UnsuitableReason.parse(p.mismatch ?? 'kind'),
  };
}

const NOTHING: TaskViewerCan = {
  manage: false,
  assign: false,
  cancel: false,
  fail: false,
  respond: false,
  declineForAgent: false,
  report: false,
  review: false,
  offerControl: false,
  stop: false,
  restart: false,
  answer: false,
};
const FINISHED = ['done', 'cancelled', 'failed'];

/** The restart command's own guards that depend on more than the task row (assignee, pending handoff). */
async function restartable(db: Reader, task: TaskRow): Promise<boolean> {
  if (!task.assignee_principal_id) return false;
  const assignee = await db
    .selectFrom('principal')
    .select('kind')
    .where('id', '=', task.assignee_principal_id)
    .executeTakeFirst();
  if (assignee?.kind !== 'agent') return false;
  return canStartAttempt(db as Tx, { kind: 'task', id: task.id });
}

/** What `actor` may do to `task` now: the role checks the commands enforce, plus the status. */
async function viewerCan(
  db: Reader,
  task: TaskRow,
  actor: Actor | undefined,
  openHandoff: boolean,
): Promise<TaskViewerCan> {
  if (!actor) return NOTHING;
  // Role checks mirror the commands; every status check asks the same table as `setStatus`.
  const status = task.status as TaskStatus;
  const assignee = task.assignee_principal_id === actor.principalId;
  const owner = task.owner_principal_id === actor.principalId;
  const manage =
    !FINISHED.includes(task.status) &&
    taskController(task) === actor.principalId &&
    (await isOwnerOrLead(db, actor, task));
  const attempt = await db
    .selectFrom('attempt')
    .select(['state', 'executor_kind'])
    .where('task_id', '=', task.id)
    .where('attempt_no', '=', task.current_attempt_no)
    .executeTakeFirst();
  // The commands' own rules: stop needs an internal attempt that is starting or running; restart a
  // recovering task whose attempts all ended (INV-19), with an agent assignee and nothing pending.
  const stop =
    attempt?.executor_kind === 'internal' &&
    (attempt.state === 'starting' || attempt.state === 'running') &&
    !FINISHED.includes(task.status) &&
    (await mayStop(db, actor, task));
  const restart =
    taskController(task) === actor.principalId &&
    canApply(status, 'restart') &&
    (attempt === undefined || attempt.state === 'ended') &&
    (await restartable(db, task));
  return {
    manage,
    stop,
    restart,
    answer:
      task.status === 'waiting' &&
      task.waiting_kind === 'input' &&
      task.waiting_on_principal_id === actor.principalId,
    assign: manage && canApply(status, 'assign'),
    respond: assignee && canApply(status, 'accept'),
    declineForAgent:
      !assignee && canApply(status, 'decline') && (await actsForAssignee(db, actor, task)),
    report: assignee && task.kind !== 'ask' && canApply(status, 'report_done'),
    review:
      (task.reviewer_principal_id ?? task.owner_principal_id) === actor.principalId &&
      canApply(status, 'accept_result'),
    cancel: owner && canApply(status, 'cancel'),
    fail: owner && canApply(status, 'fail'),
    offerControl: owner && !openHandoff,
  };
}

/**
 * The task's attempts with their stop evidence, lease, checkpoint and late results. `lateResults`
 * come from the task room's `attempt.late_result` events (INV-18): evidence only, never state.
 */
export async function attemptDtos(db: Reader, taskId: string): Promise<AttemptDto[]> {
  const attempts = await db
    .selectFrom('attempt')
    .selectAll()
    .where('task_id', '=', taskId)
    .orderBy('attempt_no')
    .execute();
  const late = await db
    .selectFrom('event')
    .select(['payload', 'created_at'])
    .where('subject_kind', '=', 'attempt')
    .where('subject_id', '=', taskId)
    .where('kind', '=', 'attempt.late_result')
    .orderBy('seq')
    .execute();
  return attempts.map((a): AttemptDto => ({
    attemptNo: a.attempt_no,
    executorPrincipalId: a.executor_principal_id,
    executorKind: a.executor_kind as 'internal' | 'external',
    state: a.state as AttemptDto['state'],
    outcome: (a.outcome as AttemptDto['outcome']) ?? null,
    startedAt: a.started_at.toISOString(),
    endedAt: a.ended_at?.toISOString() ?? null,
    stopRequestedAt: a.stop_requested_at?.toISOString() ?? null,
    stopConfirmedAt: a.stop_confirmed_at?.toISOString() ?? null,
    stopEvidence: a.stop_evidence,
    leaseExpiresAt: a.lease_expires_at?.toISOString() ?? null,
    checkpoint: (a.checkpoint as Record<string, unknown> | null) ?? {},
    lateResults: late
      .filter((e) => (e.payload as { attemptNo?: number }).attemptNo === a.attempt_no)
      .map((e) => {
        const p = e.payload as { source: 'bridge' | 'supervisor'; tool?: string; text: string };
        return {
          at: e.created_at.toISOString(),
          source: p.source,
          tool: p.tool ?? null,
          text: p.text,
        };
      }),
  }));
}

/** The decisions a stale task relied on: its latest manifest and its artifacts' head revisions. */
async function taskStaleBasis(db: Reader, taskId: string): Promise<StaleBasisDto[]> {
  const manifest = await db
    .selectFrom('run as r')
    .innerJoin('manifest as m', 'm.run_id', 'r.id')
    .select('m.decision_revision_ids')
    .where('r.task_id', '=', taskId)
    .orderBy('r.created_at', 'desc')
    .orderBy('r.id', 'desc')
    .limit(1)
    .executeTakeFirst();
  const heads = await db
    .selectFrom('artifact as a')
    .innerJoin('artifact_revision as v', (j) =>
      j.onRef('v.artifact_id', '=', 'a.id').onRef('v.rev_no', '=', 'a.head_rev_no'),
    )
    .select('v.based_on_decision_revision_ids')
    .where('a.task_id', '=', taskId)
    .execute();
  const ids = [
    ...(manifest?.decision_revision_ids ?? []),
    ...heads.flatMap((h) => h.based_on_decision_revision_ids),
  ];
  return [...(await staleBasisOf(db, ids)).values()];
}

/**
 * The asks a task made, by answering room (ruling 8 on #45): `waiting` until a publication is
 * decided, then `released` or `rejected`. An answer still `pending` is `waiting`: showing "pending
 * release" would reveal that an answer exists (V1-38).
 */
async function openAsksOf(db: Reader, taskId: string): Promise<TaskDto['openAsks']> {
  const asks = await db
    .selectFrom('task as a')
    .innerJoin('room as r', 'r.id', 'a.room_id')
    .select(['a.id', 'a.status', 'a.room_id', 'r.name'])
    .where('a.asked_from_task_id', '=', taskId)
    .orderBy('a.created_at')
    .orderBy('a.id')
    .execute();
  const out: TaskDto['openAsks'] = [];
  for (const a of asks) {
    const states = (
      await db.selectFrom('publication').select('state').where('task_id', '=', a.id).execute()
    ).map((p) => p.state);
    const state = states.some((s) =>
      ['released', 'source_updated', 'superseded', 'withdrawn'].includes(s),
    )
      ? 'released'
      : states.includes('rejected') || a.status === 'cancelled' || a.status === 'failed'
        ? 'rejected'
        : 'waiting';
    out.push({ roomId: a.room_id, roomName: a.name, state });
  }
  return out;
}

export async function buildTaskDto(db: Reader, task: TaskRow, actor?: Actor): Promise<TaskDto> {
  const [self] = await summaries(db, task.workspace_id, [task]);
  if (!self) throw new KoinosError('internal', 'Task is missing');
  const attempts = await attemptDtos(db, task.id);
  const openHandoff = await openHandoffFor(db, { taskId: task.id }, actor?.principalId);
  const controllerId = taskController(task);
  const current = attempts.find((a) => a.attemptNo === task.current_attempt_no);
  const nextStep = current?.checkpoint.next_step;
  const children = await db
    .selectFrom('task')
    .selectAll()
    .where('parent_task_id', '=', task.id)
    .orderBy('created_at')
    .execute();
  const deps = await db
    .selectFrom('task_dependency as d')
    .innerJoin('task as t', 't.id', 'd.depends_on_task_id')
    .selectAll('t')
    .where('d.task_id', '=', task.id)
    .orderBy('t.created_at')
    .execute();
  return {
    ...self,
    requestedInRoomId: task.requested_in_room_id,
    outputRoomId: task.output_room_id,
    depth: task.depth,
    team: task.team,
    brief: task.brief,
    expectedResult: task.expected_result,
    completionRequires: task.completion_requires,
    controller: controllerId
      ? ((await principalRefs(db, task.workspace_id, [controllerId])).get(controllerId) ?? null)
      : null,
    controlGeneration: task.control_generation,
    ownershipGeneration: task.ownership_generation,
    ...(openHandoff ? { openHandoff } : {}),
    currentAttemptNo: task.current_attempt_no,
    restartCount: task.restart_count,
    waiting: task.waiting_kind
      ? {
          kind: task.waiting_kind as 'input' | 'dependency',
          onPrincipalId: task.waiting_on_principal_id,
          messageId: task.waiting_message_id,
          onPerson: task.waiting_on_principal_id
            ? ((await principalRefs(db, task.workspace_id, [task.waiting_on_principal_id])).get(
                task.waiting_on_principal_id,
              ) ?? null)
            : null,
          question: task.waiting_message_id
            ? ((
                await db
                  .selectFrom('message')
                  .select('body')
                  .where('id', '=', task.waiting_message_id)
                  .executeTakeFirst()
              )?.body ?? null)
            : null,
        }
      : null,
    result: (task.result as Record<string, unknown> | null) ?? null,
    outcome: (task.outcome as 'pass' | 'fail' | 'none' | null) ?? null,
    stale: task.stale,
    staleBasis: task.stale ? await taskStaleBasis(db, task.id) : [],
    jiraIssueKey: task.jira_issue_key,
    version: task.version,
    createdAt: task.created_at.toISOString(),
    attempts,
    checkpointSummary: typeof nextStep === 'string' ? nextStep : null,
    escalated:
      task.status === 'recovering' && task.restart_count > 0 && current?.outcome === 'failed',
    children: await summaries(db, task.workspace_id, children),
    dependencies: await summaries(db, task.workspace_id, deps),
    queuedFor: await queuedFor(db, task),
    openAsks: await openAsksOf(db, task.id),
    viewerCan: await viewerCan(db, task, actor, openHandoff !== undefined),
  };
}

/** `GET /tasks/:id`: readable through its room; an `ask_only` member or a stranger gets 404 (INV-04). */
export async function getTask(db: Db, actor: Actor, taskId: string): Promise<TaskDto> {
  const task = await db
    .selectFrom('task')
    .selectAll()
    .where('id', '=', taskId)
    .where('workspace_id', '=', actor.workspaceId)
    .executeTakeFirst();
  if (!task) throw new KoinosError('not_found', 'Not found');
  await authorizeRoom(db, actor, task.room_id, 'room.read');
  return buildTaskDto(db, task, actor);
}

/** `GET /rooms/:id/tasks`: the board, newest first. */
export async function listTasks(
  db: Db,
  actor: Actor,
  roomId: string,
  status?: string,
): Promise<TaskSummaryDto[]> {
  await authorizeRoom(db, actor, roomId, 'room.read');
  let q = db.selectFrom('task').selectAll().where('room_id', '=', roomId);
  if (status) q = q.where('status', '=', status);
  const rows = await q.orderBy('created_at', 'desc').orderBy('id', 'desc').execute();
  return summaries(db, actor.workspaceId, rows);
}

/** `GET /home` `myTasks`: open tasks where the actor is owner, assignee or reviewer, in rooms they may read. */
export async function listMyTasks(db: Db, actor: Actor): Promise<TaskSummaryDto[]> {
  const rows = await db
    .selectFrom('task')
    .selectAll()
    .where('workspace_id', '=', actor.workspaceId)
    .where('status', 'not in', ['done', 'cancelled', 'failed'])
    .where((eb) =>
      eb.or([
        eb('owner_principal_id', '=', actor.principalId),
        eb('assignee_principal_id', '=', actor.principalId),
        eb('reviewer_principal_id', '=', actor.principalId),
      ]),
    )
    .orderBy('updated_at', 'desc')
    .limit(50)
    .execute();
  const readable: TaskRow[] = [];
  const checked = new Map<string, boolean>();
  for (const r of rows) {
    let ok = checked.get(r.room_id);
    if (ok === undefined) {
      ok = await authorizeRoom(db, actor, r.room_id, 'room.read').then(
        () => true,
        () => false,
      );
      checked.set(r.room_id, ok);
    }
    if (ok) readable.push(r);
  }
  void sql;
  return summaries(db, actor.workspaceId, readable);
}

/** What the board needs to create a task: the room's generation and whether the viewer may (06 G). */
export async function taskBoardMeta(
  db: Db,
  actor: Actor,
  roomId: string,
): Promise<{ controlGeneration: number; canCreate: boolean }> {
  await authorizeRoom(db, actor, roomId, 'room.read');
  const room = await db
    .selectFrom('room')
    .select('control_generation')
    .where('id', '=', roomId)
    .executeTakeFirstOrThrow();
  const posts = await authorizeRoom(db, actor, roomId, 'room.post').then(
    () => true,
    () => false,
  );
  return {
    controlGeneration: room.control_generation,
    canCreate: posts && (await controllerOf(db, roomId)) === actor.principalId,
  };
}
