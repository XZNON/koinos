import { PublicationState, type PublicationDto, type RoomRole } from '@koinos/contracts';
import type { Db, DB, Tx } from '@koinos/db';
import type { Selectable } from 'kysely';
import type { Actor } from '../authz/actor.js';
import { KoinosError } from '../errors.js';
import { principalRefs } from '../places/principals.js';
import { authorizeRoom } from '../places/rooms.js';

export type PublicationRow = Selectable<DB['publication']>;

/** The actor's roles by explicit `direct` rows; a room without a row is absent from the map. */
async function directRoles(
  db: Db | Tx,
  actor: Actor,
  roomIds: readonly string[],
): Promise<Map<string, RoomRole[]>> {
  const out = new Map<string, RoomRole[]>();
  if (roomIds.length === 0) return out;
  const rows = await db
    .selectFrom('room_member')
    .select(['room_id', 'roles'])
    .where('workspace_id', '=', actor.workspaceId)
    .where('principal_id', '=', actor.principalId)
    .where('access', '=', 'direct')
    .where('room_id', 'in', [...roomIds])
    .execute();
  for (const r of rows) out.set(r.room_id, r.roles as RoomRole[]);
  return out;
}

/**
 * Builds `PublicationDto`s as `actor` sees them. Cited decision keys are source-room text, so they
 * are listed only to `direct` members of the source room (INV-04); the audience sees the answer and
 * its state. The viewer flags come from the actor's `disclosure_owner` role in the source room.
 */
export async function publicationDtos(
  db: Db | Tx,
  actor: Actor,
  rows: readonly PublicationRow[],
): Promise<PublicationDto[]> {
  if (rows.length === 0) return [];
  const roomIds = [...new Set(rows.flatMap((r) => [r.source_room_id, r.audience_room_id]))];
  const names = new Map(
    (await db.selectFrom('room').select(['id', 'name']).where('id', 'in', roomIds).execute()).map(
      (r) => [r.id, r.name],
    ),
  );
  const roles = await directRoles(db, actor, roomIds);
  const citedIds = [...new Set(rows.flatMap((r) => r.cited_decision_revision_ids))];
  const revs = citedIds.length
    ? await db
        .selectFrom('decision_revision as r')
        .innerJoin('decision as d', 'd.id', 'r.decision_id')
        .select(['r.id', 'r.rev_no', 'r.status', 'd.key', 'd.head_rev_no'])
        .where('r.id', 'in', citedIds)
        .execute()
    : [];
  const refs = await principalRefs(
    db,
    actor.workspaceId,
    rows.flatMap((r) => (r.released_by ? [r.released_by] : [])),
  );
  return rows.map((p) => {
    const mine = roles.get(p.source_room_id);
    const owner = mine?.includes('disclosure_owner') ?? false;
    const cited = p.cited_decision_revision_ids.flatMap((id) => {
      const r = revs.find((x) => x.id === id);
      return r ? [r] : [];
    });
    const sourceChanged = cited.some((r) => r.status !== 'approved');
    const state = PublicationState.parse(p.state);
    return {
      id: p.id,
      sourceRoom: { id: p.source_room_id, name: names.get(p.source_room_id) ?? '' },
      audienceRoom: { id: p.audience_room_id, name: names.get(p.audience_room_id) ?? '' },
      taskId: p.task_id,
      body: p.body,
      citedDecisionRevisions: mine
        ? cited.map((r) => ({
            id: r.id,
            key: r.key,
            revNo: r.rev_no,
            headRevNo: r.head_rev_no,
          }))
        : [],
      allowExternal: p.allow_external,
      state,
      releasedBy: p.released_by ? (refs.get(p.released_by) ?? null) : null,
      releasedAt: p.released_at ? p.released_at.toISOString() : null,
      supersededBy: p.superseded_by,
      createdAt: p.created_at.toISOString(),
      sourceChanged,
      viewer: {
        canRelease: owner && state === 'pending' && !sourceChanged,
        canReject: owner && state === 'pending',
        canWithdraw: owner && (state === 'released' || state === 'source_updated'),
      },
    };
  });
}

/** One publication by ID as `actor` sees it, or `not_found` (INV-04). */
export async function getPublicationDto(
  db: Db | Tx,
  actor: Actor,
  publicationId: string,
): Promise<PublicationDto> {
  const row = await db
    .selectFrom('publication')
    .selectAll()
    .where('id', '=', publicationId)
    .where('workspace_id', '=', actor.workspaceId)
    .executeTakeFirst();
  if (!row) throw new KoinosError('not_found', 'Not found');
  const [dto] = await publicationDtos(db, actor, [row]);
  if (!dto) throw new KoinosError('internal', 'Publication was not built');
  return dto;
}

/**
 * `GET /rooms/:id/publications` (06). `incoming` needs `room.read` on the audience room and lists
 * only `released` and `source_updated` rows. `outgoing` lists every state and needs a `direct` row
 * in the source room; anything else is `not_found`.
 */
export async function listPublications(
  db: Db,
  actor: Actor,
  roomId: string,
  direction: 'incoming' | 'outgoing',
): Promise<PublicationDto[]> {
  await authorizeRoom(db, actor, roomId, 'room.read');
  let q = db
    .selectFrom('publication')
    .selectAll()
    .where('workspace_id', '=', actor.workspaceId)
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc');
  if (direction === 'incoming') {
    q = q
      .where('audience_room_id', '=', roomId)
      .where('state', 'in', ['released', 'source_updated']);
  } else {
    if (!(await directRoles(db, actor, [roomId])).has(roomId)) {
      throw new KoinosError('not_found', 'Not found');
    }
    q = q.where('source_room_id', '=', roomId);
  }
  return publicationDtos(db, actor, await q.execute());
}
