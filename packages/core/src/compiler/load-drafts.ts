import type { Tx } from '@koinos/db';
import type { DraftSummary } from './types.js';

/** Drafts shown in "Drafts in this room" (reply runs). */
export const ROOM_DRAFTS_LIMIT = 10;

/**
 * The audience room's 10 most recently changed drafts with their head revision (reply runs). Only
 * artifacts whose own room is `roomId` qualify. A draft is readable over HTTP by whoever may read its
 * room, so `readers` is that room's reader set and the I-1 filter never widens a draft's audience.
 */
export async function loadRoomDrafts(
  tx: Tx,
  workspaceId: string,
  roomId: string,
  readers: ReadonlySet<string>,
): Promise<DraftSummary[]> {
  const rows = await tx
    .selectFrom('artifact as a')
    .innerJoin('artifact_revision as r', (j) =>
      j.onRef('r.artifact_id', '=', 'a.id').onRef('r.rev_no', '=', 'a.head_rev_no'),
    )
    .innerJoin('principal as p', 'p.id', 'r.author_principal_id')
    .select([
      'a.id',
      'a.title',
      'a.head_rev_no',
      'r.stale',
      'r.body',
      'r.created_at',
      'p.display_name as author_name',
    ])
    .where('a.workspace_id', '=', workspaceId)
    .where('a.room_id', '=', roomId)
    .orderBy('r.created_at', 'desc')
    .orderBy('a.id', 'desc')
    .limit(ROOM_DRAFTS_LIMIT)
    .execute();
  const revisions = rows.length
    ? await tx
        .selectFrom('artifact_revision')
        .select(['artifact_id', 'cites_publication_ids'])
        .where(
          'artifact_id',
          'in',
          rows.map((r) => r.id),
        )
        .execute()
    : [];
  const cites = new Map<string, Set<string>>();
  for (const rev of revisions) {
    const set = cites.get(rev.artifact_id) ?? new Set<string>();
    for (const id of rev.cites_publication_ids) set.add(id);
    cites.set(rev.artifact_id, set);
  }
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    headRevNo: r.head_rev_no,
    stale: r.stale,
    authorName: r.author_name,
    body: r.body,
    cites: [...(cites.get(r.id) ?? [])],
    readers,
  }));
}
