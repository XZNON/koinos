import type { Tx } from '@koinos/db';
import { sql } from 'kysely';
import { roomRoleHolders, systemPrincipalId } from '../authz/roles.js';
import { appendEvent } from '../feed/append.js';
import { enqueueConflictRecheck } from '../feed/judgment-trigger.js';
import { writeNotification } from '../notifications/write.js';
import { insertSourceHold } from '../sends/holds/place.js';
import { reevaluateTask } from './reevaluate.js';

export interface WatcherInput {
  workspaceId: string;
  decisionId: string;
  key: string;
  /** The revision that stopped being the head. */
  superseded: string;
  /** The new head. */
  approved: string;
  by: { actorPrincipalId: string; realPrincipalId: string };
}

const OPEN_TASK = sql`t.status NOT IN ('done','cancelled','failed')`;

/** Rows of `sql` as a plain list. */
async function rows<T>(tx: Tx, query: ReturnType<typeof sql<T>>): Promise<T[]> {
  return (await query.execute(tx)).rows;
}

export interface WatcherScope {
  taskIds: string[];
  roomIds: string[];
}

/** Thrown when the scope grew after `decision FOR UPDATE`; the command retries from the top. */
export class ScopeGrew extends Error {
  constructor() {
    super('The watcher scope grew; retry');
  }
}

/** Unlocked read of the tasks and rooms the watcher will touch for `superseded`. */
export async function watcherScope(
  tx: Tx,
  workspaceId: string,
  decisionId: string,
  superseded: string,
): Promise<WatcherScope> {
  const revs = await rows<{ artifact_id: string }>(
    tx,
    sql`SELECT artifact_id FROM artifact_revision WHERE based_on_decision_revision_ids @> ARRAY[${superseded}]::uuid[]`,
  );
  const artifactIds = [...new Set(revs.map((r) => r.artifact_id))];
  const tasks = await rows<{ id: string }>(
    tx,
    sql`SELECT t.id FROM task t WHERE t.workspace_id = ${workspaceId} AND ${OPEN_TASK} AND (
      t.id IN (SELECT a.task_id FROM artifact a WHERE a.id = ANY(${artifactIds}::uuid[]))
      OR (SELECT m.decision_revision_ids FROM run r JOIN manifest m ON m.run_id = r.id
          WHERE r.task_id = t.id ORDER BY r.created_at DESC, r.id DESC LIMIT 1) @> ARRAY[${superseded}]::uuid[]) ORDER BY t.id`,
  );
  const taskIds = tasks.map((t) => t.id);
  const rooms = await rows<{ id: string }>(
    tx,
    sql`SELECT id FROM room WHERE id IN (
      SELECT room_id FROM decision WHERE id = ${decisionId}
      UNION SELECT room_id FROM artifact WHERE id = ANY(${artifactIds}::uuid[])
      UNION SELECT room_id FROM task WHERE id = ANY(${taskIds}::uuid[])
      UNION SELECT source_room_id FROM publication WHERE cited_decision_revision_ids @> ARRAY[${superseded}]::uuid[]
      UNION SELECT audience_room_id FROM publication WHERE cited_decision_revision_ids @> ARRAY[${superseded}]::uuid[]
    ) ORDER BY id`,
  );
  return { taskIds, roomIds: rooms.map((r) => r.id) };
}

/** Whether every task and room of `scope` is already in `locked`. */
export const scopeCovered = (scope: WatcherScope, locked: WatcherScope): boolean =>
  scope.taskIds.every((id) => locked.taskIds.includes(id)) &&
  scope.roomIds.every((id) => locked.roomIds.includes(id));

/**
 * Takes, before `decision FOR UPDATE`, the task and room locks the watcher needs, in the order
 * task, room (each by ID; #36 Q7), and repeats until a fresh read finds nothing new. The caller
 * then locks the decision and reads the scope once more: a dependent that committed in between
 * makes it throw `ScopeGrew` and the command retries, so no lock is ever taken out of order.
 */
export async function lockWatcherScope(
  tx: Tx,
  workspaceId: string,
  decisionId: string,
  superseded: string,
): Promise<WatcherScope> {
  const locked: WatcherScope = { taskIds: [], roomIds: [] };
  for (let i = 0; i < 5; i++) {
    const scope = await watcherScope(tx, workspaceId, decisionId, superseded);
    if (scopeCovered(scope, locked)) return locked;
    if (scope.taskIds.length > 0) {
      await sql`SELECT id FROM task WHERE id = ANY(${scope.taskIds}::uuid[]) ORDER BY id FOR UPDATE`.execute(
        tx,
      );
    }
    await sql`SELECT id FROM room WHERE id = ANY(${scope.roomIds}::uuid[]) ORDER BY id FOR UPDATE`.execute(
      tx,
    );
    locked.taskIds = [...new Set([...locked.taskIds, ...scope.taskIds])];
    locked.roomIds = [...new Set([...locked.roomIds, ...scope.roomIds])];
  }
  throw new ScopeGrew();
}

/**
 * The watcher (D04, Q-08, INV-25, 08 §7), run inside the approval transaction after the head
 * moved from `superseded` to `approved`:
 * 1. artifact revisions based on `superseded` are marked stale;
 * 2. `proposed` actions on them get a stale hold (a `dispatching` one is left alone, INV-13);
 * 3. open tasks whose latest manifest holds `superseded`, or that own such an artifact, are marked
 *    stale and reevaluated;
 * 4. `released` publications citing `superseded` become `source_updated`;
 * 5. owners are notified (P1), deduplicated on `watcher:<superseded>:<subject>`.
 */
export async function runWatcher(tx: Tx, input: WatcherInput): Promise<void> {
  const { workspaceId, superseded: S } = input;
  const system = await systemPrincipalId(tx, workspaceId);
  const sys = { actorPrincipalId: system, realPrincipalId: system };
  const marked = await rows<{
    id: string;
    artifact_id: string;
    room_id: string;
    task_id: string | null;
  }>(
    tx,
    sql`SELECT v.id, v.artifact_id, a.room_id, a.task_id FROM artifact_revision v JOIN artifact a ON a.id = v.artifact_id
        WHERE v.based_on_decision_revision_ids @> ARRAY[${S}]::uuid[] ORDER BY v.id`,
  );
  if (marked.length > 0) {
    await tx
      .updateTable('artifact_revision')
      .set({ stale: true })
      .where(
        'id',
        'in',
        marked.map((m) => m.id),
      )
      .where('stale', '=', false)
      .execute();
    for (const artifactId of [...new Set(marked.map((m) => m.artifact_id))]) {
      const m = marked.find((x) => x.artifact_id === artifactId);
      if (!m) continue;
      await appendEvent(tx, {
        workspaceId,
        roomId: m.room_id,
        kind: 'artifact.marked_stale',
        subjectKind: 'artifact',
        subjectId: artifactId,
        actorPrincipalId: system,
        realPrincipalId: system,
        payload: { artifactId, decisionId: input.decisionId },
      });
    }
    const actions = await tx
      .selectFrom('action')
      .select(['id', 'artifact_revision_id'])
      .where('workspace_id', '=', workspaceId)
      .where(
        'artifact_revision_id',
        'in',
        marked.map((m) => m.id),
      )
      .where('state', '=', 'proposed')
      .orderBy('id')
      .forUpdate()
      .execute();
    for (const action of actions) {
      const placed = await insertSourceHold(tx, {
        workspaceId,
        actionId: action.id,
        reason: `Based on ${input.key}, which changed`,
        placedBy: system,
        decisionRevisionId: S,
        by: sys,
      });
      if (!placed) continue;
      const row = await tx
        .selectFrom('action')
        .select(['created_by', 'room_id'])
        .where('id', '=', action.id)
        .executeTakeFirstOrThrow();
      await writeNotification(tx, {
        workspaceId,
        principalId: row.created_by,
        priority: 1,
        kind: 'send.stale',
        roomId: row.room_id,
        subjectKind: 'action',
        subjectId: action.id,
        dedupeKey: `watcher:${S}:action:${action.id}`,
      });
    }
  }
  const artifactIds = [...new Set(marked.map((m) => m.artifact_id))];
  const tasks = await rows<{
    id: string;
    room_id: string;
    owner_principal_id: string;
    controller_principal_id: string | null;
  }>(
    tx,
    sql`SELECT t.id, t.room_id, t.owner_principal_id, t.controller_principal_id FROM task t
      WHERE t.workspace_id = ${workspaceId} AND ${OPEN_TASK} AND (
      t.id IN (SELECT a.task_id FROM artifact a WHERE a.id = ANY(${artifactIds}::uuid[]))
      OR (SELECT m.decision_revision_ids FROM run r JOIN manifest m ON m.run_id = r.id
          WHERE r.task_id = t.id ORDER BY r.created_at DESC, r.id DESC LIMIT 1) @> ARRAY[${S}]::uuid[])
      ORDER BY t.id FOR UPDATE OF t`,
  );
  for (const task of tasks) {
    await tx
      .updateTable('task')
      .set({ stale: true, version: sql`version + 1`, updated_at: sql`now()` })
      .where('id', '=', task.id)
      .execute();
    await appendEvent(tx, {
      workspaceId,
      roomId: task.room_id,
      kind: 'task.updated',
      subjectKind: 'task',
      subjectId: task.id,
      actorPrincipalId: system,
      realPrincipalId: system,
      payload: { taskId: task.id, stale: true },
    });
    await reevaluateTask(tx, {
      workspaceId,
      task,
      decisionKey: input.key,
      systemPrincipalId: system,
    });
    await writeNotification(tx, {
      workspaceId,
      principalId: task.owner_principal_id,
      priority: 1,
      kind: 'task.stale',
      roomId: task.room_id,
      subjectKind: 'task',
      subjectId: task.id,
      dedupeKey: `watcher:${S}:task:${task.id}`,
    });
  }
  const pubs = await tx
    .updateTable('publication')
    .set({ state: 'source_updated' })
    .where('workspace_id', '=', workspaceId)
    .where('state', '=', 'released')
    .where(sql<boolean>`cited_decision_revision_ids @> ARRAY[${S}]::uuid[]`)
    .returning(['id', 'source_room_id', 'audience_room_id'])
    .execute();
  for (const pub of pubs) {
    for (const roomId of new Set([pub.source_room_id, pub.audience_room_id])) {
      await appendEvent(tx, {
        workspaceId,
        roomId,
        kind: 'publication.source_updated',
        subjectKind: 'publication',
        subjectId: pub.id,
        actorPrincipalId: system,
        realPrincipalId: system,
        payload: { publicationId: pub.id, decisionId: input.decisionId },
      });
    }
    for (const owner of await roomRoleHolders(
      tx,
      workspaceId,
      pub.source_room_id,
      'disclosure_owner',
    )) {
      await writeNotification(tx, {
        workspaceId,
        principalId: owner,
        priority: 1,
        kind: 'publication.source_updated',
        roomId: pub.source_room_id,
        subjectKind: 'publication',
        subjectId: pub.id,
        dedupeKey: `watcher:${S}:publication:${pub.id}`,
      });
    }
  }
  // Journey step 7: advisory re-check of the subjects that may now conflict with the new head (S12, INV-11: enqueue only).
  await enqueueConflictRecheck(tx, {
    workspaceId,
    decisionId: input.decisionId,
    approvedRevisionId: input.approved,
  });
}
