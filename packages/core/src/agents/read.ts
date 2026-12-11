import {
  AgentScope,
  AgentStatus,
  AgentTemplateKey,
  RoomAccess,
  type AgentDto,
  type AgentTemplatesDto,
  type RoomAgentsDto,
} from '@koinos/contracts';
import type { Db } from '@koinos/db';
import { decideRoomAccess } from '../authz/access.js';
import type { Actor } from '../authz/actor.js';
import { loadRoomFacts } from '../authz/load.js';
import { KoinosError } from '../errors.js';
import { principalRefs } from '../places/principals.js';
import { templateByKey } from '../runs/definitions.js';

const notFound = (): KoinosError => new KoinosError('not_found', 'Not found');

type DefRow = Awaited<ReturnType<typeof latestRows>>[number];

async function latestRows(db: Db, workspaceId: string, principalIds: readonly string[]) {
  if (principalIds.length === 0) return [];
  const rows = await db
    .selectFrom('agent_definition')
    .selectAll()
    .where('workspace_id', '=', workspaceId)
    .where('principal_id', 'in', [...principalIds])
    .orderBy('version', 'desc')
    .execute();
  const seen = new Set<string>();
  return rows.filter((r) => !seen.has(r.principal_id) && seen.add(r.principal_id));
}

/** Whether the actor manages the agent: its room's lead, its House's admin, or a workspace admin (06 Agents). */
export async function canManageAgent(db: Db, actor: Actor, d: DefRow): Promise<boolean> {
  if (actor.isAdmin) return true;
  if (d.scope === 'room' && d.room_id) {
    const room = await db
      .selectFrom('room')
      .select('lead_principal_id')
      .where('id', '=', d.room_id)
      .executeTakeFirst();
    return room?.lead_principal_id === actor.principalId;
  }
  if (d.scope === 'house' && d.house_id) {
    const g = await db
      .selectFrom('house_grant')
      .select('is_admin')
      .where('house_id', '=', d.house_id)
      .where('principal_id', '=', actor.principalId)
      .executeTakeFirst();
    return g?.is_admin === true;
  }
  return false;
}

/** Builds `AgentDto`s as `actor` sees them. Agents the actor cannot see are omitted. */
export async function buildAgentDtos(
  db: Db,
  actor: Actor,
  principalIds: readonly string[],
): Promise<AgentDto[]> {
  const defs = await latestRows(db, actor.workspaceId, principalIds);
  const memberRows = defs.length
    ? await db
        .selectFrom('room_member as m')
        .innerJoin('room as r', 'r.id', 'm.room_id')
        .select(['m.principal_id', 'm.access', 'r.id as room_id', 'r.name'])
        .where(
          'm.principal_id',
          'in',
          defs.map((d) => d.principal_id),
        )
        .orderBy('r.created_at')
        .execute()
    : [];
  const readable = new Map<string, boolean>();
  const canRead = async (roomId: string): Promise<boolean> => {
    let v = readable.get(roomId);
    if (v === undefined) {
      const f = await loadRoomFacts(db, actor.workspaceId, actor.principalId, roomId);
      v = f ? decideRoomAccess(f.facts).access === 'direct' : false;
      readable.set(roomId, v);
    }
    return v;
  };
  const refs = await principalRefs(db, actor.workspaceId, [
    ...defs.map((d) => d.principal_id),
    ...defs.flatMap((d) => (d.created_by ? [d.created_by] : [])),
  ]);
  const roomNames = new Map<string, string>();
  const houseNames = new Map<string, string>();
  const out: AgentDto[] = [];
  for (const d of defs) {
    const principal = refs.get(d.principal_id);
    if (!principal) continue;
    const rooms = [];
    for (const m of memberRows.filter((x) => x.principal_id === d.principal_id)) {
      if (await canRead(m.room_id)) {
        rooms.push({ id: m.room_id, name: m.name, access: RoomAccess.parse(m.access) });
      }
    }
    const manages = await canManageAgent(db, actor, d);
    const visible =
      actor.isAdmin || rooms.length > 0 || (d.scope === 'house' && manages) || manages;
    let houseVisible = false;
    if (!visible && d.house_id) {
      houseVisible =
        (await db
          .selectFrom('house_grant')
          .select('principal_id')
          .where('house_id', '=', d.house_id)
          .where('principal_id', '=', actor.principalId)
          .executeTakeFirst()) !== undefined;
    }
    if (!visible && !houseVisible) continue;
    let room: { id: string; name: string } | undefined;
    if (d.room_id) {
      if (!roomNames.has(d.room_id)) {
        const r = await db
          .selectFrom('room')
          .select('name')
          .where('id', '=', d.room_id)
          .executeTakeFirst();
        roomNames.set(d.room_id, r?.name ?? '');
      }
      room = { id: d.room_id, name: roomNames.get(d.room_id) ?? '' };
    }
    let house: { id: string; name: string } | undefined;
    if (d.house_id) {
      if (!houseNames.has(d.house_id)) {
        const h = await db
          .selectFrom('house')
          .select('name')
          .where('id', '=', d.house_id)
          .executeTakeFirst();
        houseNames.set(d.house_id, h?.name ?? '');
      }
      house = { id: d.house_id, name: houseNames.get(d.house_id) ?? '' };
    }
    // A helper's card shows its task (10 section 4.7, S16).
    const helperTask = d.task_id
      ? await db
          .selectFrom('task')
          .select(['id', 'title'])
          .where('id', '=', d.task_id)
          .executeTakeFirst()
      : undefined;
    const retired = d.status === 'retired';
    const editable = manages && !retired && d.scope !== 'task' && d.template_key !== 'personal';
    const isMaster =
      d.template_key === 'room-master' ||
      (await db
        .selectFrom('room')
        .select('id')
        .where('master_agent_id', '=', d.principal_id)
        .executeTakeFirst()) !== undefined;
    out.push({
      principal,
      definitionId: d.id,
      version: d.version,
      templateKey: AgentTemplateKey.parse(d.template_key),
      kind: d.kind as AgentDto['kind'],
      scope: AgentScope.parse(d.scope),
      ...(room ? { room } : {}),
      ...(house ? { house } : {}),
      ...(helperTask ? { task: helperTask } : {}),
      team: d.team,
      accepts: d.accepts,
      toolGrant: d.tool_grant,
      modelRoute: d.model_route,
      duty: d.direction,
      createdBy: d.created_by ? (refs.get(d.created_by) ?? null) : null,
      status: AgentStatus.parse(d.status),
      rooms,
      viewerCan: {
        edit: editable,
        retire: editable && !isMaster,
        setRooms: editable && d.scope === 'house',
      },
    });
  }
  return principalIds.flatMap((id) => out.filter((a) => a.principal.id === id));
}

/** `GET /agents/:principalId`. */
export async function getAgent(db: Db, actor: Actor, principalId: string): Promise<AgentDto> {
  const [dto] = await buildAgentDtos(db, actor, [principalId]);
  if (!dto) throw notFound();
  return dto;
}

/** Whether the actor may add an agent to the room (its lead or a workspace admin). */
export async function mayAddToRoom(db: Db, actor: Actor, roomId: string): Promise<boolean> {
  if (actor.isAdmin) return true;
  const room = await db
    .selectFrom('room')
    .select(['lead_principal_id', 'kind'])
    .where('id', '=', roomId)
    .where('workspace_id', '=', actor.workspaceId)
    .executeTakeFirst();
  return room?.kind !== 'home' && room?.lead_principal_id === actor.principalId;
}

/** `GET /rooms/:id/agents`: the master first, then every agent with a row in the room; retired agents are not listed. */
export async function listRoomAgents(db: Db, actor: Actor, roomId: string): Promise<RoomAgentsDto> {
  const facts = await loadRoomFacts(db, actor.workspaceId, actor.principalId, roomId);
  if (!facts || decideRoomAccess(facts.facts).access !== 'direct') throw notFound();
  const room = await db
    .selectFrom('room')
    .select('master_agent_id')
    .where('id', '=', roomId)
    .executeTakeFirstOrThrow();
  const members = await db
    .selectFrom('room_member as m')
    .innerJoin('principal as p', 'p.id', 'm.principal_id')
    .select('m.principal_id')
    .where('m.room_id', '=', roomId)
    .where('p.kind', '=', 'agent')
    .orderBy('m.created_at')
    .execute();
  const ids = [
    ...(room.master_agent_id ? [room.master_agent_id] : []),
    ...members.map((m) => m.principal_id).filter((id) => id !== room.master_agent_id),
  ];
  const items = (await buildAgentDtos(db, actor, ids)).filter((a) => a.status !== 'retired');
  return { items, viewerCan: { add: await mayAddToRoom(db, actor, roomId) } };
}

/** `GET /agent-templates`. */
export function listAgentTemplates(selectableRoutes: readonly string[]): AgentTemplatesDto {
  return {
    templates: (['worker', 'reviewer'] as const).map((key) => {
      const t = templateByKey(key);
      return {
        key,
        kind: t.kind,
        displayName: t.display_name,
        duty: t.direction,
        accepts: t.accepts,
        toolGrant: t.tool_grant,
        modelRoute: t.model_route,
      };
    }),
    routes: [...selectableRoutes],
  };
}

export type { DefRow };

/** INV-31: a personal agent, a helper and a retired agent can never be added to a room by hand. */
export async function assertAddableAgent(db: Db, principalId: string): Promise<void> {
  const d = await db
    .selectFrom('agent_definition')
    .select(['template_key', 'scope', 'status'])
    .where('principal_id', '=', principalId)
    .orderBy('version', 'desc')
    .limit(1)
    .executeTakeFirst();
  if (d && (d.template_key === 'personal' || d.scope === 'task' || d.status === 'retired')) {
    throw new KoinosError('validation_failed', 'This agent cannot be added to a room');
  }
}
