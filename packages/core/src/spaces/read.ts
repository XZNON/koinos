import { SpaceProposalState, type PrincipalRef, type SpaceProposalDto } from '@koinos/contracts';
import type { DB, Db } from '@koinos/db';
import type { Selectable } from 'kysely';
import type { Actor } from '../authz/actor.js';
import { authorizeRoom } from '../authz/load.js';
import { KoinosError } from '../errors.js';
import { principalRefs } from '../places/principals.js';
import { canCreate } from './authority.js';
import type { StoredRoom } from './resolve.js';

type Row = Selectable<DB['space_proposal']>;

/** Builds the cards of `rows` as `viewer` sees them; the caller has checked `room.read` on each room. */
export async function spaceProposalDtos(
  db: Db,
  viewer: Actor,
  rows: readonly Row[],
): Promise<SpaceProposalDto[]> {
  const stored = rows.map((r) => r.rooms as unknown as StoredRoom[]);
  const ids = rows.flatMap((r, i) => [
    r.proposed_by,
    r.acting_for_principal_id,
    ...(r.decided_by ? [r.decided_by] : []),
    ...stored[i]!.flatMap((s) => [...s.memberIds, ...s.agentIds, ...(s.leadId ? [s.leadId] : [])]),
  ]);
  const refs = await principalRefs(db, viewer.workspaceId, ids);
  const ref = (id: string): PrincipalRef => {
    const found = refs.get(id);
    if (!found) throw new KoinosError('internal', 'A proposal principal is missing');
    return found;
  };
  const houseIds = [...new Set(rows.flatMap((r) => (r.house_id ? [r.house_id] : [])))];
  const houses = houseIds.length
    ? await db
        .selectFrom('house')
        .select(['id', 'name'])
        .where('workspace_id', '=', viewer.workspaceId)
        .where('id', 'in', houseIds)
        .execute()
    : [];
  const houseName = new Map(houses.map((h) => [h.id, h.name]));
  const may = new Map<string | null, boolean>();
  const mayCreate = async (houseId: string | null): Promise<boolean> => {
    if (!may.has(houseId)) may.set(houseId, await canCreate(db, viewer, { houseId }));
    return may.get(houseId) ?? false;
  };
  const out: SpaceProposalDto[] = [];
  for (const [i, r] of rows.entries()) {
    const state = SpaceProposalState.parse(r.state);
    const open = state === 'proposed';
    const authority = open && (await mayCreate(r.house_id));
    out.push({
      id: r.id,
      roomId: r.room_id,
      state,
      createdVia: r.created_via === 'approval' || r.created_via === 'allow' ? r.created_via : null,
      fellBack: r.fell_back,
      proposedBy: ref(r.proposed_by),
      actingFor: ref(r.acting_for_principal_id),
      house: {
        id: r.house_id,
        name: r.house_id ? (houseName.get(r.house_id) ?? '') : (r.new_house_name ?? ''),
        isNew: r.house_id === null,
      },
      rooms: stored[i]!.map((s) => ({
        name: s.name,
        purpose: s.purpose,
        members: s.memberIds.map(ref),
        lead: s.leadId ? ref(s.leadId) : null,
        agents: s.agentIds.map(ref),
      })),
      createdHouseId: r.created_house_id,
      createdRoomIds: r.created_room_ids,
      decidedBy: r.decided_by ? ref(r.decided_by) : null,
      decidedAt: r.decided_at?.toISOString() ?? null,
      createdAt: r.created_at.toISOString(),
      viewerCan: {
        approve: authority,
        decline: open && (authority || r.acting_for_principal_id === viewer.principalId),
      },
    });
  }
  return out;
}

/** `GET /rooms/:id/space-proposals`: newest first, at most 50, for anyone who can read the room. */
export async function listRoomSpaceProposals(
  db: Db,
  actor: Actor,
  roomId: string,
): Promise<SpaceProposalDto[]> {
  await authorizeRoom(db, actor, roomId, 'room.read');
  const rows = await db
    .selectFrom('space_proposal')
    .selectAll()
    .where('room_id', '=', roomId)
    .where('workspace_id', '=', actor.workspaceId)
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .limit(50)
    .execute();
  return spaceProposalDtos(db, actor, rows);
}
