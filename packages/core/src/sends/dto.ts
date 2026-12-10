import {
  ActionState,
  ApprovalRetiredReason,
  ApprovalState,
  JiraTarget,
  SendAudience,
  type ActionDto,
  type ApprovalDto,
  type ArtifactRevisionDto,
} from '@koinos/contracts';
import type { Db, DB, Tx } from '@koinos/db';
import type { Selectable } from 'kysely';
import type { Actor } from '../authz/actor.js';
import { KoinosError } from '../errors.js';
import { principalRefs } from '../places/principals.js';
import { hasRoomRole } from '../authz/roles.js';
import { holdsPublisher, isRealPerson } from './guards.js';
import { holdDtos } from './holds/dto.js';

export type ActionRow = Selectable<DB['action']>;
export type ApprovalRow = Selectable<DB['approval']>;
export type RevisionRow = Selectable<DB['artifact_revision']>;

export function approvalDto(row: ApprovalRow): ApprovalDto {
  return {
    id: row.id,
    actionId: row.action_id,
    publisherId: row.publisher_principal_id,
    artifactRevisionId: row.artifact_revision_id,
    target: JiraTarget.parse(row.target),
    audience: SendAudience.parse(row.audience),
    state: ApprovalState.parse(row.state),
    retiredReason: row.retired_reason ? ApprovalRetiredReason.parse(row.retired_reason) : null,
    createdAt: row.created_at.toISOString(),
    endedAt: row.ended_at ? row.ended_at.toISOString() : null,
  };
}

type StaleBasis = ArtifactRevisionDto['staleBasis'][number];

/** The cited decision revisions that are not the approved head, with the key and the head number. */
async function staleBasisOf(db: Db | Tx, ids: readonly string[]): Promise<Map<string, StaleBasis>> {
  const out = new Map<string, StaleBasis>();
  if (ids.length === 0) return out;
  const rows = await db
    .selectFrom('decision_revision as r')
    .innerJoin('decision as d', 'd.id', 'r.decision_id')
    .select(['r.id', 'r.status', 'r.rev_no', 'd.id as decision_id', 'd.key', 'd.head_rev_no'])
    .where('r.id', 'in', [...new Set(ids)])
    .execute();
  for (const r of rows) {
    if (r.status === 'approved') continue;
    out.set(r.id, {
      decisionId: r.decision_id,
      key: r.key,
      revNo: r.rev_no,
      headRevNo: r.head_rev_no,
    });
  }
  return out;
}

export async function revisionDtos(
  db: Db | Tx,
  workspaceId: string,
  rows: readonly RevisionRow[],
): Promise<ArtifactRevisionDto[]> {
  const refs = await principalRefs(
    db,
    workspaceId,
    rows.map((r) => r.author_principal_id),
  );
  const basis = await staleBasisOf(
    db,
    rows.flatMap((r) => r.based_on_decision_revision_ids),
  );
  return rows.map((r) => {
    const author = refs.get(r.author_principal_id);
    if (!author) throw new KoinosError('internal', 'Revision author is missing');
    return {
      id: r.id,
      revNo: r.rev_no,
      body: r.body,
      author,
      runId: r.run_id,
      stale: r.stale,
      basedOn: r.based_on_decision_revision_ids,
      staleBasis: r.based_on_decision_revision_ids.flatMap((id) => basis.get(id) ?? []),
      cites: r.cites_publication_ids,
      createdAt: r.created_at.toISOString(),
    };
  });
}

/** Builds `ActionDto`s as `actor` sees them (viewer flags included). The caller has checked room access. */
export async function actionDtos(
  db: Db | Tx,
  actor: Actor,
  rows: readonly ActionRow[],
): Promise<ActionDto[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const revisions = await db
    .selectFrom('artifact_revision')
    .select(['id', 'rev_no'])
    .where('id', 'in', [...new Set(rows.map((r) => r.artifact_revision_id))])
    .execute();
  const revNo = new Map(revisions.map((r) => [r.id, r.rev_no]));
  const holds = await db
    .selectFrom('hold')
    .selectAll()
    .where('action_id', 'in', ids)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  const holdDto = await holdDtos(
    db,
    actor,
    holds,
    new Map(rows.map((r) => [r.id, { roomId: r.room_id, proposed: r.state === 'proposed' }])),
  );
  const approvals = await db
    .selectFrom('approval')
    .selectAll()
    .where('action_id', 'in', ids)
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .execute();
  const real = await isRealPerson(db, actor);
  const publisherIn = new Map<string, boolean>();
  const editorIn = new Map<string, boolean>();
  for (const roomId of new Set(rows.map((r) => r.room_id))) {
    editorIn.set(
      roomId,
      await hasRoomRole(db, actor.workspaceId, roomId, actor.principalId, 'editor'),
    );
    publisherIn.set(
      roomId,
      real && (await holdsPublisher(db, actor.workspaceId, roomId, actor.principalId)),
    );
  }
  return rows.map((row): ActionDto => {
    const mine = approvals.filter((a) => a.action_id === row.id);
    const live = mine.find((a) => a.state === 'active' || a.state === 'consumed') ?? null;
    const rowHolds = holds.filter((h) => h.action_id === row.id);
    const blocked = rowHolds.some((h) => h.state === 'active');
    const isPublisher = publisherIn.get(row.room_id) ?? false;
    const proposed = row.state === 'proposed';
    return {
      id: row.id,
      roomId: row.room_id,
      artifactId: row.artifact_id,
      artifactRevisionId: row.artifact_revision_id,
      revNo: revNo.get(row.artifact_revision_id) ?? 1,
      connector: 'jira',
      operation: 'comment.create',
      target: JiraTarget.parse(row.target),
      audience: SendAudience.parse(row.audience),
      state: ActionState.parse(row.state),
      createdBy: row.created_by,
      claimedBy: row.claimed_by,
      claimedAt: row.claimed_at ? row.claimed_at.toISOString() : null,
      uncertainSince: row.uncertain_since ? row.uncertain_since.toISOString() : null,
      holds: holdDto.filter((h) => h.actionId === row.id),
      approval: live ? approvalDto(live) : null,
      approvals: mine.map(approvalDto),
      receipt: (row.provider_receipt as Record<string, unknown> | null) ?? null,
      discrepancy: (row.discrepancy as Record<string, unknown> | null) ?? null,
      retryOf: row.retry_of_action_id,
      viewer: {
        canApprove: proposed && isPublisher && !blocked && live === null,
        canConfirm:
          proposed &&
          isPublisher &&
          !blocked &&
          live?.state === 'active' &&
          live.publisher_principal_id === actor.principalId,
        canCancel: proposed && (row.created_by === actor.principalId || isPublisher),
        canSendAgain: row.state === 'unknown' && isPublisher,
        canCheckAgain: row.state === 'unknown' && isPublisher,
        canPlaceHold: proposed && (editorIn.get(row.room_id) ?? false),
      },
      version: row.version,
      createdAt: row.created_at.toISOString(),
    };
  });
}

export async function actionDto(db: Db | Tx, actor: Actor, row: ActionRow): Promise<ActionDto> {
  const [dto] = await actionDtos(db, actor, [row]);
  if (!dto) throw new KoinosError('internal', 'Action was not stored');
  return dto;
}
