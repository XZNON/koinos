import {
  RoomAccess,
  RoomKind,
  RoomRole,
  RoomStatus,
  type CreateRoomBody,
  type PrincipalRef,
  type RoomDto,
  type RoomMemberDto,
  type RoomSummaryDto,
  type RoomsQuery,
  type UpdateRoomBody,
} from '@koinos/contracts';
import { int8ToNumber, type Db, type Tx } from '@koinos/db';
import { decideRoomAccess, type RoomFacts } from '../authz/access.js';
import type { Actor } from '../authz/actor.js';
import { check } from '../authz/check.js';
import { authorizeHouse, authorizeRoom, loadRoomFacts, loadRoomResource } from '../authz/load.js';
import { assertAddableAgent } from '../agents/read.js';
import { createRoomMaster } from '../runs/definitions.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { openHandoffFor } from '../handoffs/read.js';
import { controllerOf } from '../sends/guards.js';
import { principalRefs } from './principals.js';

// S1 and S3 import these from here; the loaders live with the access rules.
export { authorizeRoom, loadRoomResource };

const notFound = (): KoinosError => new KoinosError('not_found', 'Not found');

/** The agent behind a room's space proposal (D25). */
async function spaceProposer(db: Db, proposalId: string): Promise<string | null> {
  const row = await db
    .selectFrom('space_proposal')
    .select('proposed_by')
    .where('id', '=', proposalId)
    .executeTakeFirst();
  return row?.proposed_by ?? null;
}

/** Builds the `RoomDto` as `principalId` sees it. The caller has checked `room.read`. */
export async function buildRoomDto(
  db: Db,
  workspaceId: string,
  principalId: string,
  roomId: string,
): Promise<RoomDto> {
  const loaded = await loadRoomFacts(db, workspaceId, principalId, roomId);
  if (!loaded) throw notFound();
  const room = await db
    .selectFrom('room')
    .selectAll()
    .where('id', '=', roomId)
    .where('workspace_id', '=', workspaceId)
    .executeTakeFirstOrThrow();
  const rows = await db
    .selectFrom('room_member')
    .select(['principal_id', 'access', 'roles'])
    .where('room_id', '=', roomId)
    .where('workspace_id', '=', workspaceId)
    .orderBy('created_at')
    .execute();
  const rowIds = new Set(rows.map((m) => m.principal_id));
  // A full grant reaches every room and workroom of the House without a row (INV-03).
  const fullGrantIds =
    room.house_id && (room.kind === 'room' || room.kind === 'workroom')
      ? (
          await db
            .selectFrom('house_grant')
            .select('principal_id')
            .where('house_id', '=', room.house_id)
            .where('workspace_id', '=', workspaceId)
            .where('level', '=', 'full')
            .execute()
        ).map((g) => g.principal_id)
      : [];
  const effectiveController = await controllerOf(db, roomId);
  const ids = [
    ...(effectiveController ? [effectiveController] : []),
    ...rows.map((m) => m.principal_id),
    ...fullGrantIds,
    ...[room.lead_principal_id, room.controller_principal_id, room.master_agent_id].filter(
      (v): v is string => v !== null,
    ),
  ];
  const proposer = room.space_proposal_id ? await spaceProposer(db, room.space_proposal_id) : null;
  const refs = await principalRefs(db, workspaceId, proposer ? [...ids, proposer] : ids);
  const ref = (id: string | null): PrincipalRef | null => (id ? (refs.get(id) ?? null) : null);
  const openHandoff = await openHandoffFor(db, { roomId }, principalId);
  const fullSet = new Set(fullGrantIds);
  const members: RoomMemberDto[] = [];
  for (const m of rows) {
    const principal = refs.get(m.principal_id);
    if (!principal) continue;
    members.push({
      principal,
      access: fullSet.has(m.principal_id) ? 'direct' : RoomAccess.parse(m.access),
      roles: m.roles.map((r) => RoomRole.parse(r)),
      via: 'member',
    });
  }
  for (const id of fullGrantIds) {
    const principal = refs.get(id);
    if (!principal || rowIds.has(id)) continue;
    members.push({ principal, access: 'direct', roles: [], via: 'house' });
  }
  const mine = rows.find((m) => m.principal_id === principalId);
  return {
    id: room.id,
    houseId: room.house_id,
    kind: RoomKind.parse(room.kind),
    name: room.name,
    status: RoomStatus.parse(room.status),
    lead: ref(room.lead_principal_id),
    controller: ref(effectiveController),
    controlGeneration: room.control_generation,
    ownershipGeneration: room.ownership_generation,
    master: ref(room.master_agent_id),
    myAccess: decideRoomAccess(loaded.facts).access ?? 'direct',
    myRoles: (mine?.roles ?? []).map((r) => RoomRole.parse(r)),
    members,
    judgmentsEnabled: room.judgments_enabled,
    lastSeq: int8ToNumber(room.last_seq),
    ...(openHandoff ? { openHandoff } : {}),
    ...(room.space_proposal_id ? { purpose: room.purpose, proposedBy: ref(proposer) } : {}),
    // The rule `offerHandoffCommand` checks: the lead of a non-Home room, with no open handoff.
    viewerCan: {
      offerControl:
        room.kind !== 'home' && room.lead_principal_id === principalId && openHandoff === undefined,
      control: effectiveController === principalId,
    },
  };
}

/** `GET /rooms/:id`. */
export async function getRoom(db: Db, actor: Actor, roomId: string): Promise<RoomDto> {
  await authorizeRoom(db, actor, roomId, 'room.read');
  return buildRoomDto(db, actor.workspaceId, actor.principalId, roomId);
}

/**
 * `GET /rooms`: the rooms the actor reaches by row or grant, as decided by `decideRoomAccess`.
 * `ask_only` entries carry name and master only (INV-04). Homes are listed only for `kind=home`.
 */
export async function listRooms(
  db: Db,
  actor: Actor,
  query: Partial<RoomsQuery> = {},
): Promise<RoomSummaryDto[]> {
  // A House the actor cannot see is as absent as a random ID (INV-02).
  if (query.houseId) await authorizeHouse(db, actor, query.houseId, 'house.read');
  const me = await db
    .selectFrom('principal')
    .select('acts_for_principal_id')
    .where('id', '=', actor.principalId)
    .where('workspace_id', '=', actor.workspaceId)
    .where('status', '=', 'active')
    .executeTakeFirst();
  if (!me) return [];
  let q = db
    .selectFrom('room as r')
    .leftJoin('room_member as m', (j) =>
      j.onRef('m.room_id', '=', 'r.id').on('m.principal_id', '=', actor.principalId),
    )
    .leftJoin('house_grant as g', (j) =>
      j.onRef('g.house_id', '=', 'r.house_id').on('g.principal_id', '=', actor.principalId),
    )
    .select([
      'r.id',
      'r.name',
      'r.kind',
      'r.house_id',
      'r.owner_principal_id',
      'r.lead_principal_id',
      'r.master_agent_id',
      'r.last_seq',
      'm.access as m_access',
      'g.level as g_level',
      'g.is_admin as g_admin',
    ])
    .where('r.workspace_id', '=', actor.workspaceId)
    .where('r.status', '=', 'active')
    .where((eb) =>
      eb.or([eb('m.principal_id', 'is not', null), eb('g.principal_id', 'is not', null)]),
    )
    .where('r.kind', query.kind ? '=' : '<>', query.kind ?? 'home');
  if (query.houseId) q = q.where('r.house_id', '=', query.houseId);
  const rows = await q.orderBy('r.created_at').orderBy('r.id').execute();

  const visible = rows.flatMap((r) => {
    const facts: RoomFacts = {
      kind: 'room',
      workspaceId: actor.workspaceId,
      principalWorkspaceId: actor.workspaceId,
      principalId: actor.principalId,
      principalActsFor: me.acts_for_principal_id,
      roomKind: RoomKind.parse(r.kind),
      ownerPrincipalId: r.owner_principal_id,
      leadPrincipalId: r.lead_principal_id,
      membership: r.m_access ? RoomAccess.parse(r.m_access) : null,
      grant: r.g_level
        ? { level: r.g_level as 'full' | 'explicit', isAdmin: r.g_admin ?? false }
        : null,
    };
    const { access } = decideRoomAccess(facts);
    return access ? [{ r, access }] : [];
  });
  const refs = await principalRefs(
    db,
    actor.workspaceId,
    visible.flatMap(({ r }) => [r.master_agent_id, r.lead_principal_id]).filter((v) => v !== null),
  );
  const ref = (id: string | null): PrincipalRef | null => (id ? (refs.get(id) ?? null) : null);
  return visible.map(({ r, access }): RoomSummaryDto => {
    if (access === 'ask_only') {
      return { id: r.id, name: r.name, master: ref(r.master_agent_id), access: 'ask_only' };
    }
    return {
      id: r.id,
      name: r.name,
      master: ref(r.master_agent_id),
      access: 'direct',
      houseId: r.house_id,
      kind: RoomKind.parse(r.kind),
      lead: ref(r.lead_principal_id),
      lastSeq: int8ToNumber(r.last_seq),
    };
  });
}

export const CREATE_ROOM_ROUTE_ID = 'POST /rooms';
export const UPDATE_ROOM_ROUTE_ID = 'PATCH /rooms/:id';

export type CreateRoomInput = Omit<CreateRoomBody, 'commandKey'>;

/** What a space proposal adds to a new room (D25): its lead, one-line purpose and the proposal. */
export interface RoomCreateExtras {
  leadPrincipalId?: string | undefined;
  purpose?: string | undefined;
  spaceProposalId?: string | undefined;
}

async function validateCreate(
  tx: Tx,
  actor: Actor,
  body: CreateRoomInput,
  extras: RoomCreateExtras = {},
): Promise<void> {
  const ids = [...new Set([...body.memberIds, ...body.agentIds])];
  const found = ids.length
    ? await tx
        .selectFrom('principal as p')
        .leftJoin('house_grant as g', (j) =>
          j.onRef('g.principal_id', '=', 'p.id').on('g.house_id', '=', body.houseId),
        )
        .select(['p.id', 'p.kind', 'p.status', 'g.level as g_level'])
        .where('p.workspace_id', '=', actor.workspaceId)
        .where('p.id', 'in', ids)
        .execute()
    : [];
  const byId = new Map(found.map((p) => [p.id, p]));
  // A principal of another workspace is as absent as a random ID (INV-02).
  if (ids.some((id) => !byId.has(id))) throw notFound();
  for (const id of body.memberIds) {
    const p = byId.get(id);
    if (!p || p.status !== 'active' || p.kind === 'system') {
      throw new KoinosError('validation_failed', 'A member cannot be added to a room');
    }
    if (p.kind === 'user' && !p.g_level) {
      throw new KoinosError('validation_failed', 'Members must hold a grant in the House');
    }
  }
  const lead = extras.leadPrincipalId;
  if (lead && lead !== actor.principalId) {
    // A named lead is a person who is a member of the new room.
    if (!body.memberIds.includes(lead) || byId.get(lead)?.kind !== 'user') {
      throw new KoinosError('validation_failed', 'The lead must be a person among the members');
    }
  }
  for (const id of body.agentIds) {
    const p = byId.get(id);
    if (!p || p.status !== 'active' || (p.kind !== 'agent' && p.kind !== 'external_agent')) {
      throw new KoinosError('validation_failed', 'agentIds must be agents');
    }
    await assertAddableAgent(tx, id);
  }
  if (body.originTaskId) {
    const task = await tx
      .selectFrom('task')
      .select('room_id')
      .where('id', '=', body.originTaskId)
      .where('workspace_id', '=', actor.workspaceId)
      .executeTakeFirst();
    if (!task) throw notFound();
    // The actor must be able to read the room the task lives in (ruling 7).
    await authorizeRoom(tx, actor, task.room_id, 'room.read');
  }
}

/**
 * Creates a room in the actor's name, in the caller's transaction: authorizes, validates, writes the
 * room, its own new room master (D24) and the members, and appends `room.created` as seq 1 (INV-23).
 * Shared by `POST /rooms` and an approved space proposal (D25); the actor is always a person.
 */
export async function createRoomTx(
  tx: Tx,
  actor: Actor,
  body: CreateRoomInput,
  extras: RoomCreateExtras = {},
): Promise<string> {
  const house = await authorizeHouse(tx, actor, body.houseId, 'house.read');
  check(actor, `room.create:${body.kind}`, house);
  await validateCreate(tx, actor, body, extras);
  const lead = extras.leadPrincipalId ?? actor.principalId;
  const room = await tx
    .insertInto('room')
    .values({
      workspace_id: actor.workspaceId,
      house_id: body.houseId,
      kind: body.kind,
      name: body.name,
      lead_principal_id: lead,
      origin_task_id: body.originTaskId ?? null,
      purpose: extras.purpose ?? null,
      space_proposal_id: extras.spaceProposalId ?? null,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  // D24: the master is always a new `room-master` agent; `agentIds` only add members.
  const master = await createRoomMaster(tx, {
    workspaceId: actor.workspaceId,
    roomId: room.id,
    roomName: body.name,
    addedBy: actor.principalId,
  });
  const memberIds = [
    ...new Set([actor.principalId, lead, ...body.memberIds, ...body.agentIds]),
  ].filter((id) => id !== master);
  await tx
    .insertInto('room_member')
    .values(
      memberIds.map((principalId) => ({
        workspace_id: actor.workspaceId,
        room_id: room.id,
        principal_id: principalId,
        access: 'direct',
        added_by: actor.principalId,
      })),
    )
    .execute();
  await appendEvent(tx, {
    workspaceId: actor.workspaceId,
    roomId: room.id,
    kind: 'room.created',
    subjectKind: 'room',
    subjectId: room.id,
    actorPrincipalId: actor.principalId,
    realPrincipalId: actor.realPrincipalId,
    payload: {
      roomId: room.id,
      kind: body.kind,
      name: body.name,
      ...(extras.spaceProposalId ? { spaceProposalId: extras.spaceProposalId } : {}),
    },
  });
  // 05 Agent definition: the master's creation is written after `room.created`, which stays seq 1.
  await appendEvent(tx, {
    workspaceId: actor.workspaceId,
    roomId: room.id,
    kind: 'agent.created',
    subjectKind: 'agent',
    subjectId: master,
    actorPrincipalId: actor.principalId,
    realPrincipalId: actor.realPrincipalId,
    payload: { principalId: master, scope: 'room', templateKey: 'room-master' },
  });
  return room.id;
}

/** `POST /rooms` as an idempotent command (INV-24); `room.created` is the room's seq 1 (INV-23). */
export function createRoomCommand(
  db: Db,
  actor: Actor,
  body: CreateRoomBody,
): Promise<CommandOutcome<RoomDto>> {
  const authorize = async (d: Db): Promise<void> => {
    const house = await authorizeHouse(d, actor, body.houseId, 'house.read');
    check(actor, `room.create:${body.kind}`, house);
  };
  return runCommand<RoomDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: CREATE_ROOM_ROUTE_ID,
      authorize,
      body,
    },
    async (tx) => {
      const roomId = await createRoomTx(tx, actor, body);
      return {
        status: 201,
        body: await buildRoomDto(tx, actor.workspaceId, actor.principalId, roomId),
      };
    },
  );
}

/** `PATCH /rooms/:id`: the lead renames, archives or toggles judgments. */
export function updateRoomCommand(
  db: Db,
  actor: Actor,
  roomId: string,
  body: UpdateRoomBody,
): Promise<CommandOutcome<RoomDto>> {
  const authorize = async (d: Db): Promise<void> => {
    await authorizeRoom(d, actor, roomId, 'room.update');
  };
  return runCommand<RoomDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: UPDATE_ROOM_ROUTE_ID,
      authorize,
      params: { id: roomId },
      body,
    },
    async (tx) => {
      await authorize(tx);
      const changes: Record<string, unknown> = {};
      if (body.name !== undefined) changes.name = body.name;
      if (body.judgmentsEnabled !== undefined) changes.judgmentsEnabled = body.judgmentsEnabled;
      if (body.status !== undefined) changes.status = body.status;
      await tx
        .updateTable('room')
        .set({
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.judgmentsEnabled !== undefined
            ? { judgments_enabled: body.judgmentsEnabled }
            : {}),
          ...(body.status !== undefined ? { status: body.status } : {}),
        })
        .where('id', '=', roomId)
        .where('workspace_id', '=', actor.workspaceId)
        .execute();
      await appendEvent(tx, {
        workspaceId: actor.workspaceId,
        roomId,
        kind: 'room.updated',
        subjectKind: 'room',
        subjectId: roomId,
        actorPrincipalId: actor.principalId,
        realPrincipalId: actor.realPrincipalId,
        payload: changes,
      });
      return {
        status: 200,
        body: await buildRoomDto(tx, actor.workspaceId, actor.principalId, roomId),
      };
    },
  );
}
