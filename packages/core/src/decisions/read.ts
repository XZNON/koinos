import type {
  DecisionDto,
  DecisionRevisionDto,
  HouseDecisionHeadDto,
  StaleBasisDto,
} from '@koinos/contracts';
import type { Db, DB, Tx } from '@koinos/db';
import type { Selectable } from 'kysely';
import type { Actor } from '../authz/actor.js';
import { hasRoomRole } from '../authz/roles.js';
import { KoinosError } from '../errors.js';
import { principalRefs } from '../places/principals.js';
import { authorizeRoom } from '../places/rooms.js';
import { mayDecide } from './rules.js';

type DecisionRow = Selectable<DB['decision']>;
type RevisionRow = Selectable<DB['decision_revision']>;

const notFound = (): KoinosError => new KoinosError('not_found', 'Not found');

export function revisionDto(r: RevisionRow): DecisionRevisionDto {
  return {
    id: r.id,
    decisionId: r.decision_id,
    revNo: r.rev_no,
    value: r.value,
    rationale: r.rationale,
    sourceMessageIds: r.source_message_ids,
    status: r.status as DecisionRevisionDto['status'],
    supersedesRevisionId: r.supersedes_revision_id,
    proposedBy: r.proposed_by,
    proposedInRunId: r.proposed_in_run_id,
    decidedBy: r.decided_by,
    decidedAt: r.decided_at ? r.decided_at.toISOString() : null,
    createdAt: r.created_at.toISOString(),
  };
}

async function dto(
  db: Db | Tx,
  actor: Actor,
  d: DecisionRow,
  revisions: readonly RevisionRow[],
): Promise<DecisionDto> {
  const authority = await hasRoomRole(
    db,
    actor.workspaceId,
    d.room_id,
    actor.principalId,
    'decision_authority',
  );
  const refs = await principalRefs(db, actor.workspaceId, [
    ...revisions.map((r) => r.proposed_by),
    ...revisions.flatMap((r) => (r.decided_by ? [r.decided_by] : [])),
  ]);
  const mapped = revisions.map((r) => {
    const base = {
      ...revisionDto(r),
      ...(refs.get(r.proposed_by) ? { proposer: refs.get(r.proposed_by) } : {}),
      decider: r.decided_by ? (refs.get(r.decided_by) ?? null) : null,
    };
    const open = r.status === 'proposed';
    const who = { authority, own: r.proposed_by === actor.principalId };
    return {
      ...base,
      // Only proposals of this decision's own room move; the same rule as the commands.
      viewerCan: {
        approve: open && mayDecide('approve', who),
        reject: open && mayDecide('reject', who),
        withdraw: open && mayDecide('withdraw', who),
      },
    };
  });
  return {
    id: d.id,
    roomId: d.room_id,
    key: d.key,
    releaseScope: d.release_scope as DecisionDto['releaseScope'],
    headRevNo: d.head_rev_no,
    head: mapped.find((r) => r.status === 'approved') ?? null,
    revisions: mapped,
    viewer: {
      canApprove: authority,
      canPropose: true,
    },
  };
}

/** Whether the actor holds any grant in the House of the room (the House-scope reader rule). */
async function holdsHouseGrant(db: Db | Tx, actor: Actor, roomId: string): Promise<boolean> {
  const row = await db
    .selectFrom('room as r')
    .innerJoin('house_grant as g', 'g.house_id', 'r.house_id')
    .select('g.principal_id')
    .where('r.id', '=', roomId)
    .where('g.principal_id', '=', actor.principalId)
    .executeTakeFirst();
  return row !== undefined;
}

async function canReadRoom(db: Db, actor: Actor, roomId: string): Promise<boolean> {
  try {
    await authorizeRoom(db, actor, roomId, 'room.read');
    return true;
  } catch (e) {
    if (e instanceof KoinosError && e.code === 'not_found') return false;
    throw e;
  }
}

/** `GET /rooms/:id/decisions`: the room's keys, plus the House's house-scope heads (#8, #7). */
export async function listRoomDecisions(
  db: Db,
  actor: Actor,
  roomId: string,
): Promise<DecisionDto[]> {
  await authorizeRoom(db, actor, roomId, 'room.read');
  const own = await db
    .selectFrom('decision')
    .selectAll()
    .where('room_id', '=', roomId)
    .where('workspace_id', '=', actor.workspaceId)
    .orderBy('key')
    .execute();
  const room = await db
    .selectFrom('room')
    .select('house_id')
    .where('id', '=', roomId)
    .executeTakeFirstOrThrow();
  const others = room.house_id
    ? await db
        .selectFrom('decision as d')
        .innerJoin('room as r', 'r.id', 'd.room_id')
        .selectAll('d')
        .where('d.workspace_id', '=', actor.workspaceId)
        .where('r.house_id', '=', room.house_id)
        .where('d.room_id', '<>', roomId)
        .where('d.release_scope', '=', 'house')
        .where('d.head_rev_no', '>', 0)
        .orderBy('d.key')
        .execute()
    : [];
  const out: DecisionDto[] = [];
  for (const d of own) out.push(await dto(db, actor, d, await revisionsOf(db, d.id, false)));
  for (const d of others) out.push(await dto(db, actor, d, await revisionsOf(db, d.id, true)));
  return out;
}

async function revisionsOf(db: Db | Tx, decisionId: string, approvedOnly: boolean) {
  let q = db
    .selectFrom('decision_revision')
    .selectAll()
    .where('decision_id', '=', decisionId)
    .orderBy('rev_no', 'desc');
  if (approvedOnly) q = q.where('status', 'in', ['approved', 'superseded']);
  return q.execute();
}

/**
 * `GET /decisions/:id`. Room readers see every revision. A House grant holder who cannot read the
 * room sees a house-scope decision's approved and superseded revisions only, never its proposals.
 * Anything else is `not_found` (INV-02, INV-04).
 */
export async function getDecision(db: Db, actor: Actor, decisionId: string): Promise<DecisionDto> {
  const d = await db
    .selectFrom('decision')
    .selectAll()
    .where('id', '=', decisionId)
    .where('workspace_id', '=', actor.workspaceId)
    .executeTakeFirst();
  if (!d) throw notFound();
  if (await canReadRoom(db, actor, d.room_id)) {
    return dto(db, actor, d, await revisionsOf(db, d.id, false));
  }
  if (d.release_scope === 'house' && (await holdsHouseGrant(db, actor, d.room_id))) {
    const revisions = await revisionsOf(db, d.id, true);
    if (revisions.length > 0) return dto(db, actor, d, revisions);
  }
  throw notFound();
}

/** The approved heads of the room's keys, for S12's conflict warnings. */
export async function listDecisionHeads(
  db: Db,
  roomId: string,
): Promise<
  { decisionId: string; key: string; revisionId: string; revNo: number; value: string }[]
> {
  const rows = await db
    .selectFrom('decision as d')
    .innerJoin('decision_revision as r', 'r.decision_id', 'd.id')
    .select(['d.id as decision_id', 'd.key', 'r.id as revision_id', 'r.rev_no', 'r.value'])
    .where('d.room_id', '=', roomId)
    .where('r.status', '=', 'approved')
    .orderBy('d.key')
    .execute();
  return rows.map((r) => ({
    decisionId: r.decision_id,
    key: r.key,
    revisionId: r.revision_id,
    revNo: r.rev_no,
    value: r.value,
  }));
}

/** The cited decision revisions that are not the approved head, by revision id (Stale badge). */
export async function staleBasisOf(
  db: Db | Tx,
  ids: readonly string[],
): Promise<Map<string, StaleBasisDto>> {
  const out = new Map<string, StaleBasisDto>();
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

/** The approved heads of a House's house-scope decisions, for a House grant holder only. */
export async function listHouseDecisionHeads(
  db: Db,
  actor: Actor,
  houseId: string,
): Promise<HouseDecisionHeadDto[]> {
  // I-1 and the #8 reader rule: only a House grant holder reads house-scope values; a workspace
  // admin who may see the House without a grant gets none.
  const granted = await db
    .selectFrom('house_grant')
    .select('principal_id')
    .where('house_id', '=', houseId)
    .where('principal_id', '=', actor.principalId)
    .executeTakeFirst();
  if (!granted) return [];
  const workspaceId = actor.workspaceId;
  const rows = await db
    .selectFrom('decision as d')
    .innerJoin('room as ro', 'ro.id', 'd.room_id')
    .innerJoin('decision_revision as r', 'r.decision_id', 'd.id')
    .select(['d.id as decision_id', 'd.room_id', 'd.key', 'r.rev_no', 'r.value'])
    .where('d.workspace_id', '=', workspaceId)
    .where('ro.house_id', '=', houseId)
    .where('d.release_scope', '=', 'house')
    .where('r.status', '=', 'approved')
    .orderBy('d.key')
    .execute();
  return rows.map((r) => ({
    decisionId: r.decision_id,
    roomId: r.room_id,
    key: r.key,
    revNo: r.rev_no,
    value: r.value,
  }));
}
