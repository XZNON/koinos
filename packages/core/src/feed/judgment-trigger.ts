import {
  JUDGMENT_OP_VERSIONS,
  JUDGMENT_RECHECK_CAP,
  type EventKind,
  type JudgmentEvaluatePayload,
  type JudgmentOp,
} from '@koinos/contracts';
import { enqueue, type Tx } from '@koinos/db';
import { sql } from 'kysely';

/**
 * The only way a subject change reaches `core/judgments` (INV-11, ruling 1 on #47): this file
 * enqueues a job in the caller's transaction and imports nothing but `@koinos/db`,
 * `@koinos/contracts` and `kysely`. The job becomes claimable after commit (INV-23).
 */

const TRIGGER_KINDS: readonly EventKind[] = [
  'message.created',
  'artifact.created',
  'artifact.revision_saved',
  'task.created',
  'task.updated',
];

export interface JudgmentTriggerInput {
  workspaceId: string;
  roomId: string;
  kind: EventKind;
  subjectId: string;
  actorPrincipalId: string;
  seq: number;
  payload: Record<string, unknown> | undefined;
}

const key = (op: JudgmentOp, subjectId: string, tail = ''): string =>
  `judgment:${op}:${subjectId}:${JUDGMENT_OP_VERSIONS[op]}${tail}`;

function enqueueEvaluate(
  tx: Tx,
  workspaceId: string,
  payload: JudgmentEvaluatePayload,
  dedupeKey: string,
) {
  // One attempt (08 §8): a crashed evaluation shows nothing, which is safe.
  return enqueue(tx, {
    lane: 'worker',
    kind: 'judgment.evaluate',
    workspaceId,
    payload,
    dedupeKey,
    maxAttempts: 1,
  });
}

/** Called by `appendEvent` when the room has `judgments_enabled`. No-op for other event kinds. */
export async function enqueueJudgmentForEvent(tx: Tx, e: JudgmentTriggerInput): Promise<void> {
  if (!TRIGGER_KINDS.includes(e.kind)) return;
  if (e.kind === 'message.created') {
    // The message row is written after its event, so the author is the event's actor.
    const author = await tx
      .selectFrom('principal')
      .select('kind')
      .where('id', '=', e.actorPrincipalId)
      .where('workspace_id', '=', e.workspaceId)
      .executeTakeFirst();
    if (!author || author.kind === 'system') return;
    const op: JudgmentOp = author.kind === 'user' ? 'decision_chip' : 'conflict_warning';
    await enqueueEvaluate(
      tx,
      e.workspaceId,
      { op, subjectKind: 'message', subjectId: e.subjectId },
      key(op, e.subjectId),
    );
    return;
  }
  if (e.kind === 'artifact.created' || e.kind === 'artifact.revision_saved') {
    const revNo = e.payload?.['revNo'];
    if (typeof revNo !== 'number') return;
    const revision = await tx
      .selectFrom('artifact_revision')
      .select('id')
      .where('artifact_id', '=', e.subjectId)
      .where('rev_no', '=', revNo)
      .executeTakeFirst();
    if (!revision) return;
    await enqueueEvaluate(
      tx,
      e.workspaceId,
      { op: 'conflict_warning', subjectKind: 'artifact_revision', subjectId: revision.id },
      key('conflict_warning', revision.id),
    );
    return;
  }
  if (e.kind === 'task.updated') {
    // Only an edit of the brief or title changes the text. The watcher's stale marks and a claim's
    // stale:false are not edits, and the re-check on approval already covers non-stale tasks (ruling 3).
    const fields = e.payload?.['fields'];
    if (!Array.isArray(fields) || !(fields.includes('title') || fields.includes('brief'))) return;
  }
  // Task events repeat on one subject, so the event seq keeps each edit's job distinct (ruling 2).
  await enqueueEvaluate(
    tx,
    e.workspaceId,
    { op: 'conflict_warning', subjectKind: 'task', subjectId: e.subjectId },
    key('conflict_warning', e.subjectId, `:${e.seq}`),
  );
}

/**
 * Journey step 7 (ruling 3): after revision `approvedRevisionId` became a head, re-check the
 * briefs of open tasks and the head drafts with a `proposed` send in judgment-enabled rooms of the
 * decision's room (and of its House for a house-scope decision), at most 20, never a subject the
 * watcher marked stale. Whether every reader of a room may read the decision is decided again when
 * the job runs (I-1, `core/judgments/candidates`).
 */
export async function enqueueConflictRecheck(
  tx: Tx,
  input: { workspaceId: string; decisionId: string; approvedRevisionId: string },
): Promise<number> {
  const d = await tx
    .selectFrom('decision as d')
    .innerJoin('room as r', 'r.id', 'd.room_id')
    .select(['d.room_id', 'd.release_scope', 'r.house_id'])
    .where('d.id', '=', input.decisionId)
    .executeTakeFirst();
  if (!d) return 0;
  const houseId = d.release_scope === 'house' ? d.house_id : null;
  const inScope = sql`(r.id = ${d.room_id} OR (${houseId}::uuid IS NOT NULL AND r.house_id = ${houseId}::uuid))`;
  const tasks = (
    await sql<{ id: string }>`SELECT t.id FROM task t JOIN room r ON r.id = t.room_id
      WHERE t.workspace_id = ${input.workspaceId} AND r.judgments_enabled AND ${inScope}
        AND t.status NOT IN ('done','cancelled','failed') AND NOT t.stale
      ORDER BY t.id LIMIT ${JUDGMENT_RECHECK_CAP}`.execute(tx)
  ).rows;
  const drafts = (
    await sql<{ id: string }>`SELECT v.id FROM artifact a JOIN room r ON r.id = a.room_id
      JOIN artifact_revision v ON v.artifact_id = a.id AND v.rev_no = a.head_rev_no
      WHERE a.workspace_id = ${input.workspaceId} AND r.judgments_enabled AND ${inScope} AND NOT v.stale
        AND EXISTS (SELECT 1 FROM action x WHERE x.artifact_revision_id = v.id AND x.state = 'proposed')
      ORDER BY v.id LIMIT ${JUDGMENT_RECHECK_CAP}`.execute(tx)
  ).rows;
  const subjects = [
    ...tasks.map((t) => ({ kind: 'task' as const, id: t.id })),
    ...drafts.map((v) => ({ kind: 'artifact_revision' as const, id: v.id })),
  ].slice(0, JUDGMENT_RECHECK_CAP);
  for (const s of subjects) {
    await enqueueEvaluate(
      tx,
      input.workspaceId,
      { op: 'conflict_warning', subjectKind: s.kind, subjectId: s.id },
      key('conflict_warning', s.id, `:rc:${input.approvedRevisionId}`),
    );
  }
  return subjects.length;
}
