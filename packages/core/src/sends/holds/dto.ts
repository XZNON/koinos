import { HoldClearMode, HoldKind, HoldState, type HoldDto, type RoomRole } from '@koinos/contracts';
import type { Db, DB, Tx } from '@koinos/db';
import type { Selectable } from 'kysely';
import type { Actor } from '../../authz/actor.js';
import { KoinosError } from '../../errors.js';
import { principalRefs } from '../../places/principals.js';
import { clearVerdict } from './rules.js';

export type HoldRow = Selectable<DB['hold']>;

/** The actor's roles in each room, by explicit `direct` rows. */
async function rolesByRoom(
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
 * Builds `HoldDto`s as `actor` sees them: placer and clearer refs, the decision key, revision and
 * current head, and the viewer flags from the same clear matrix the commands use. The caller has
 * checked room access. `actions` gives each hold's room and whether its action is `proposed`.
 */
export async function holdDtos(
  db: Db | Tx,
  actor: Actor,
  rows: readonly HoldRow[],
  actions: ReadonlyMap<string, { roomId: string; proposed: boolean }>,
): Promise<HoldDto[]> {
  if (rows.length === 0) return [];
  const refs = await principalRefs(
    db,
    actor.workspaceId,
    rows.flatMap((h) => (h.cleared_by ? [h.placed_by, h.cleared_by] : [h.placed_by])),
  );
  const revIds = [
    ...new Set(rows.flatMap((h) => (h.decision_revision_id ? [h.decision_revision_id] : []))),
  ];
  const revs = revIds.length
    ? await db
        .selectFrom('decision_revision as r')
        .innerJoin('decision as d', 'd.id', 'r.decision_id')
        .select(['r.id', 'r.decision_id', 'r.rev_no', 'd.key', 'd.head_rev_no'])
        .where('r.id', 'in', revIds)
        .execute()
    : [];
  const pubIds = [...new Set(rows.flatMap((h) => (h.publication_id ? [h.publication_id] : [])))];
  const pubs = pubIds.length
    ? await db
        .selectFrom('publication as p')
        .innerJoin('room as r', 'r.id', 'p.source_room_id')
        .select(['p.id', 'p.source_room_id', 'r.name'])
        .where('p.id', 'in', pubIds)
        .execute()
    : [];
  const roles = await rolesByRoom(db, actor, [
    ...new Set([
      ...[...actions.values()].map((a) => a.roomId),
      ...pubs.map((p) => p.source_room_id),
    ]),
  ]);
  return rows.map((h) => {
    const placer = refs.get(h.placed_by);
    if (!placer) throw new KoinosError('internal', 'Hold placer is missing');
    const rev = revs.find((r) => r.id === h.decision_revision_id);
    const act = actions.get(h.action_id);
    const pub = pubs.find((p) => p.id === h.publication_id);
    const mine = act ? (roles.get(act.roomId) ?? []) : [];
    const can = (mode: 'mark_ready' | 'backup_clear' | 'stale_override'): boolean =>
      clearVerdict({
        kind: HoldKind.parse(h.kind),
        active: h.state === 'active',
        actionProposed: act?.proposed ?? false,
        mode,
        roles: mine,
        isPlacer: h.placed_by === actor.principalId,
        reason: 'x',
      }) === 'ok';
    return {
      id: h.id,
      actionId: h.action_id,
      kind: HoldKind.parse(h.kind),
      reason: h.reason,
      state: HoldState.parse(h.state),
      placedBy: placer,
      publicationId: h.publication_id,
      publication: pub
        ? { id: pub.id, sourceRoomId: pub.source_room_id, sourceRoomName: pub.name }
        : null,
      decisionRevision: rev
        ? {
            id: rev.id,
            decisionId: rev.decision_id,
            key: rev.key,
            revNo: rev.rev_no,
            headRevNo: rev.head_rev_no,
          }
        : null,
      clearMode: h.clear_mode ? HoldClearMode.parse(h.clear_mode) : null,
      clearedBy: h.cleared_by ? (refs.get(h.cleared_by) ?? null) : null,
      clearReason: h.clear_reason,
      createdAt: h.created_at.toISOString(),
      clearedAt: h.cleared_at ? h.cleared_at.toISOString() : null,
      viewer: {
        canMarkReady: can('mark_ready'),
        canBackupClear: can('backup_clear'),
        canOverrideStale: can('stale_override'),
        canGrantClearance:
          h.kind === 'clearance' &&
          h.state === 'active' &&
          (act?.proposed ?? false) &&
          pub !== undefined &&
          (roles.get(pub.source_room_id) ?? []).includes('disclosure_owner'),
      },
    };
  });
}
