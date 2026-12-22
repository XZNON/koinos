import type { ProposeSpaceInput } from '@koinos/contracts';
import type { Db } from '@koinos/db';
import { assertAddableAgent } from '../agents/read.js';
import { listRoomReaders } from '../authz/readers.js';
import { KoinosError } from '../errors.js';

/** One proposed room as stored: ids resolved by code, never names (immutable, D25). */
export interface StoredRoom {
  name: string;
  purpose: string;
  memberIds: string[];
  leadId: string | null;
  agentIds: string[];
}

export interface ResolvedProposal {
  houseId: string | null;
  newHouseName: string | null;
  rooms: StoredRoom[];
}

const fail = (message: string): KoinosError => new KoinosError('validation_failed', message);

/** The room a proposal is made in: a shared room or a workroom, so the I-1 audience is the room's readers. */
async function proposalRoom(db: Db, workspaceId: string, roomId: string) {
  const room = await db
    .selectFrom('room')
    .select(['id', 'house_id', 'kind'])
    .where('id', '=', roomId)
    .where('workspace_id', '=', workspaceId)
    .executeTakeFirst();
  if (!room) throw new KoinosError('not_found', 'Not found');
  if ((room.kind !== 'room' && room.kind !== 'workroom') || !room.house_id) {
    throw fail('Spaces can be proposed only from a shared room');
  }
  return { id: room.id, houseId: room.house_id };
}

/** Active people who read the proposal room and agents with a `direct` row in it, by id. */
async function candidates(db: Db, workspaceId: string, roomId: string) {
  const readers = await listRoomReaders(db, workspaceId, roomId);
  const people = readers.length
    ? await db
        .selectFrom('principal')
        .select(['id', 'display_name'])
        .where('workspace_id', '=', workspaceId)
        .where('kind', '=', 'user')
        .where('status', '=', 'active')
        .where('id', 'in', readers)
        .execute()
    : [];
  const agents = await db
    .selectFrom('room_member as m')
    .innerJoin('principal as p', 'p.id', 'm.principal_id')
    .select(['p.id', 'p.display_name'])
    .where('m.room_id', '=', roomId)
    .where('m.access', '=', 'direct')
    .where('p.workspace_id', '=', workspaceId)
    .where('p.status', '=', 'active')
    .where('p.kind', 'in', ['agent', 'external_agent'])
    .execute();
  return { people, agents };
}

function byName(list: { id: string; display_name: string }[], what: string) {
  const map = new Map<string, string[]>();
  for (const p of list) {
    const k = p.display_name.trim().toLowerCase();
    map.set(k, [...(map.get(k) ?? []), p.id]);
  }
  return (name: string): string => {
    const ids = map.get(name.trim().toLowerCase()) ?? [];
    if (ids.length !== 1) {
      throw fail(
        ids.length === 0
          ? `${what} "${name}" is not in this room`
          : `${what} "${name}" matches more than one in this room`,
      );
    }
    return ids[0]!;
  };
}

/**
 * Turns the names an agent gave into ids and checks the structure (D25): people are readers of the
 * proposal room, agents are addable agents with a `direct` row there, a lead is one of the members,
 * and for an existing House every member already holds a grant in it. A new House gives its named
 * people a grant at approval, so none is required here.
 */
export async function resolveProposal(
  db: Db,
  workspaceId: string,
  roomId: string,
  input: ProposeSpaceInput,
): Promise<ResolvedProposal> {
  const room = await proposalRoom(db, workspaceId, roomId);
  const { people, agents } = await candidates(db, workspaceId, roomId);
  const person = byName(people, 'Person');
  const agent = byName(agents, 'Agent');
  const rooms: StoredRoom[] = [];
  for (const r of input.rooms) {
    const memberIds = [...new Set(r.members.map(person))];
    const leadId = r.lead === undefined ? null : person(r.lead);
    if (leadId && !memberIds.includes(leadId)) throw fail('The lead must be one of the members');
    const agentIds = [...new Set(r.agents.map(agent))];
    for (const id of agentIds) await assertAddableAgent(db, id);
    rooms.push({ name: r.name, purpose: r.purpose, memberIds, leadId, agentIds });
  }
  if (!input.house_name) {
    const ids = [...new Set(rooms.flatMap((r) => r.memberIds))];
    const held = ids.length
      ? await db
          .selectFrom('house_grant')
          .select('principal_id')
          .where('house_id', '=', room.houseId)
          .where('principal_id', 'in', ids)
          .execute()
      : [];
    const have = new Set(held.map((g) => g.principal_id));
    if (ids.some((id) => !have.has(id))) throw fail('Members must hold a grant in the House');
  }
  return {
    houseId: input.house_name ? null : room.houseId,
    newHouseName: input.house_name ?? null,
    rooms,
  };
}

/**
 * At approval the stored ids are checked again against the room as it is now: every person still
 * reads the proposal room and every agent is still an addable member of it, so I-1 holds when the
 * rooms are created. The House grants are checked by `createRoomTx`.
 */
export async function revalidateProposal(
  db: Db,
  workspaceId: string,
  roomId: string,
  rooms: readonly StoredRoom[],
): Promise<void> {
  await proposalRoom(db, workspaceId, roomId);
  const { people, agents } = await candidates(db, workspaceId, roomId);
  const readers = new Set(people.map((p) => p.id));
  const direct = new Set(agents.map((a) => a.id));
  for (const r of rooms) {
    if (r.memberIds.some((id) => !readers.has(id)) || r.agentIds.some((id) => !direct.has(id))) {
      throw fail('Someone in this proposal can no longer be added');
    }
    for (const id of r.agentIds) await assertAddableAgent(db, id);
  }
}
