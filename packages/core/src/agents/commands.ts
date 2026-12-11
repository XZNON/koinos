import type {
  AgentDto,
  CreateAgentBody,
  CreateHouseAgentBody,
  SetAgentRoomsBody,
  UpdateAgentBody,
} from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import { endRunInTx } from '../runs/end.js';
import { emitReplyRequestEvent } from '../chat/reply-requests.js';
import type { Actor } from '../authz/actor.js';
import { authorizeHouse } from '../authz/load.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import {
  createAgentFromTemplate,
  insertVersion,
  roleFieldsFromBody,
  templateByKey,
  validateRoleFields,
} from '../runs/definitions.js';
import { lockRooms } from '../sends/locks.js';
import { buildAgentDtos, canManageAgent, getAgent, mayAddToRoom } from './read.js';

export const CREATE_ROOM_AGENT_ROUTE_ID = 'POST /rooms/:id/agents';
export const CREATE_HOUSE_AGENT_ROUTE_ID = 'POST /houses/:id/agents';
export const SET_AGENT_ROOMS_ROUTE_ID = 'PUT /agents/:principalId/rooms';
export const UPDATE_AGENT_ROUTE_ID = 'PATCH /agents/:principalId';
export const RETIRE_AGENT_ROUTE_ID = 'POST /agents/:principalId/retire';

const notFound = (): KoinosError => new KoinosError('not_found', 'Not found');
const forbidden = (): KoinosError => new KoinosError('forbidden', 'Not allowed');

type EventKind = 'agent.created' | 'agent.updated' | 'agent.rooms_changed' | 'agent.retired';

async function emit(
  tx: Tx,
  actor: Actor,
  kind: EventKind,
  principalId: string,
  roomIds: readonly string[],
  payload: Record<string, unknown> = {},
): Promise<void> {
  const ids = [...new Set(roomIds)].sort();
  await lockRooms(tx, ids);
  for (const roomId of ids) {
    await appendEvent(tx, {
      workspaceId: actor.workspaceId,
      roomId,
      kind,
      subjectKind: 'agent',
      subjectId: principalId,
      actorPrincipalId: actor.principalId,
      realPrincipalId: actor.realPrincipalId,
      payload: { principalId, ...payload },
    });
  }
}

async function loadRoom(db: Db | Tx, actor: Actor, roomId: string) {
  const room = await db
    .selectFrom('room')
    .select(['id', 'kind', 'house_id', 'status'])
    .where('id', '=', roomId)
    .where('workspace_id', '=', actor.workspaceId)
    .executeTakeFirst();
  if (!room) throw notFound();
  return room;
}

/** Rooms of `houseId` named by `roomIds`; a room of another House or a Home is `validation_failed`. */
async function requireHouseRooms(
  tx: Db | Tx,
  actor: Actor,
  houseId: string,
  roomIds: readonly string[],
) {
  const ids = [...new Set(roomIds)];
  if (ids.length === 0) return ids;
  const rows = await tx
    .selectFrom('room')
    .select('id')
    .where('workspace_id', '=', actor.workspaceId)
    .where('house_id', '=', houseId)
    .where('status', '=', 'active')
    .where('id', 'in', ids)
    .execute();
  if (rows.length !== ids.length) {
    throw new KoinosError('validation_failed', 'Rooms must belong to this House', {
      field: 'roomIds',
    });
  }
  return ids;
}

async function addRows(tx: Tx, actor: Actor, principalId: string, roomIds: readonly string[]) {
  if (roomIds.length === 0) return;
  await tx
    .insertInto('room_member')
    .values(
      roomIds.map((room_id) => ({
        workspace_id: actor.workspaceId,
        room_id,
        principal_id: principalId,
        access: 'direct',
        roles: [] as string[],
        added_by: actor.principalId,
      })),
    )
    .onConflict((oc) => oc.columns(['room_id', 'principal_id']).doUpdateSet({ access: 'direct' }))
    .execute();
}

function validateBody(body: CreateAgentBody, selectable: readonly string[]): void {
  validateRoleFields(templateByKey(body.templateKey), body, selectable);
}

/** `POST /rooms/:id/agents`: the room's lead (or a workspace admin) adds a Worker or Reviewer. */
export function createRoomAgentCommand(
  db: Db,
  actor: Actor,
  roomId: string,
  body: CreateAgentBody,
  selectableRoutes: readonly string[],
): Promise<CommandOutcome<AgentDto>> {
  const authorize = async (d: Db): Promise<void> => {
    const room = await loadRoom(d, actor, roomId);
    if (!actor.isAdmin) {
      const readable = await d
        .selectFrom('room_member')
        .select('principal_id')
        .where('room_id', '=', roomId)
        .where('principal_id', '=', actor.principalId)
        .executeTakeFirst();
      const lead = await mayAddToRoom(d, actor, roomId);
      if (!readable && !lead) throw notFound();
      if (!lead) throw forbidden();
    }
    if (room.kind === 'home') throw new KoinosError('validation_failed', 'A Home has no agents');
  };
  return runCommand<AgentDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: CREATE_ROOM_AGENT_ROUTE_ID,
      authorize,
      params: { id: roomId },
      body,
    },
    async (tx) => {
      await authorize(tx);
      validateBody(body, selectableRoutes);
      const { principalId } = await createAgentFromTemplate(tx, {
        workspaceId: actor.workspaceId,
        templateKey: body.templateKey,
        place: { scope: 'room', roomId },
        createdBy: actor.principalId,
        ...roleFieldsFromBody(body),
      });
      await addRows(tx, actor, principalId, [roomId]);
      await emit(tx, actor, 'agent.created', principalId, [roomId], { scope: 'room' });
      return { status: 201, body: await getAgent(tx, actor, principalId) };
    },
  );
}

/** `POST /houses/:id/agents`: a House admin (or workspace admin) adds a House agent to rooms of the House. */
export function createHouseAgentCommand(
  db: Db,
  actor: Actor,
  houseId: string,
  body: CreateHouseAgentBody,
  selectableRoutes: readonly string[],
): Promise<CommandOutcome<AgentDto>> {
  const authorize = async (d: Db): Promise<void> => {
    const resource = await authorizeHouse(d, actor, houseId, 'house.read');
    if (!actor.isAdmin && resource.grant?.isAdmin !== true) throw forbidden();
  };
  return runCommand<AgentDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: CREATE_HOUSE_AGENT_ROUTE_ID,
      authorize,
      params: { id: houseId },
      body,
    },
    async (tx) => {
      await authorize(tx);
      validateBody(body, selectableRoutes);
      const roomIds = await requireHouseRooms(tx, actor, houseId, body.roomIds);
      const { principalId } = await createAgentFromTemplate(tx, {
        workspaceId: actor.workspaceId,
        templateKey: body.templateKey,
        place: { scope: 'house', houseId },
        createdBy: actor.principalId,
        ...roleFieldsFromBody(body),
      });
      await addRows(tx, actor, principalId, roomIds);
      await emit(tx, actor, 'agent.created', principalId, roomIds, { scope: 'house' });
      return { status: 201, body: await getAgent(tx, actor, principalId) };
    },
  );
}

async function loadManaged(db: Db | Tx, actor: Actor, principalId: string, forUpdate = false) {
  let q = db
    .selectFrom('agent_definition')
    .selectAll()
    .where('workspace_id', '=', actor.workspaceId)
    .where('principal_id', '=', principalId)
    .orderBy('version', 'desc')
    .limit(1);
  if (forUpdate) q = q.forUpdate();
  const d = await q.executeTakeFirst();
  if (!d) throw notFound();
  const [seen] = await buildAgentDtos(db as Db, actor, [principalId]);
  if (!seen) throw notFound();
  if (
    !(await canManageAgent(db as Db, actor, d)) ||
    d.scope === 'task' ||
    d.template_key === 'personal'
  ) {
    throw forbidden();
  }
  return d;
}

async function openTaskCount(
  tx: Db | Tx,
  principalId: string,
  roomIds?: readonly string[],
): Promise<number> {
  let q = tx
    .selectFrom('task')
    .select('id')
    .where('assignee_principal_id', '=', principalId)
    .where('status', 'not in', ['done', 'cancelled', 'failed']);
  if (roomIds) q = q.where('room_id', 'in', [...roomIds]);
  return (await q.execute()).length;
}

/** `PATCH /agents/:principalId`: an edit adds a version; runs keep the one they pinned. */
export function updateAgentCommand(
  db: Db,
  actor: Actor,
  principalId: string,
  body: UpdateAgentBody,
  selectableRoutes: readonly string[],
): Promise<CommandOutcome<AgentDto>> {
  const authorize = async (d: Db): Promise<void> => {
    await loadManaged(d, actor, principalId);
  };
  return runCommand<AgentDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: UPDATE_AGENT_ROUTE_ID,
      authorize,
      params: { principalId },
      body,
    },
    async (tx) => {
      const d = await loadManaged(tx, actor, principalId, true);
      if (d.status === 'retired') throw new KoinosError('conflict', 'This agent is retired');
      if (d.version !== body.version) {
        throw new KoinosError('conflict', 'The agent changed; reload and try again', {
          current: { version: d.version },
        });
      }
      const t = templateByKey(d.template_key as 'worker');
      const next = {
        toolGrant: body.toolGrant ?? d.tool_grant,
        accepts: body.accepts ?? d.accepts,
        modelRoute: body.modelRoute ?? d.model_route,
      };
      // A room master keeps its automatic route and grant; only roles are edited with a selectable route.
      if (body.toolGrant || body.accepts || body.modelRoute) {
        validateRoleFields(t, next, body.modelRoute ? selectableRoutes : [next.modelRoute]);
      }
      await insertVersion(tx, d.workspace_id, principalId, d.version + 1, {
        templateKey: t.key,
        kind: d.kind,
        team: body.team === undefined ? d.team : body.team,
        accepts: next.accepts,
        modelRoute: next.modelRoute,
        toolGrant: next.toolGrant,
        systemPrompt: d.system_prompt,
        direction: body.duty ?? d.direction,
        place:
          d.scope === 'house' && d.house_id
            ? { scope: 'house', houseId: d.house_id }
            : { scope: 'room', roomId: d.room_id ?? '' },
        createdBy: d.created_by,
      });
      if (body.name !== undefined) {
        await tx
          .updateTable('principal')
          .set({ display_name: body.name })
          .where('id', '=', principalId)
          .execute();
      }
      const rows = await tx
        .selectFrom('room_member')
        .select('room_id')
        .where('principal_id', '=', principalId)
        .execute();
      await emit(
        tx,
        actor,
        'agent.updated',
        principalId,
        rows.map((r) => r.room_id),
        {
          version: d.version + 1,
        },
      );
      return { status: 200, body: await getAgent(tx, actor, principalId) };
    },
  );
}

/** `PUT /agents/:principalId/rooms`: a House agent's `direct` rows become exactly `roomIds`. */
export function setAgentRoomsCommand(
  db: Db,
  actor: Actor,
  principalId: string,
  body: SetAgentRoomsBody,
): Promise<CommandOutcome<AgentDto>> {
  const authorize = async (d: Db): Promise<void> => {
    await loadManaged(d, actor, principalId);
  };
  return runCommand<AgentDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: SET_AGENT_ROOMS_ROUTE_ID,
      authorize,
      params: { principalId },
      body,
    },
    async (tx) => {
      const d = await loadManaged(tx, actor, principalId, true);
      if (d.scope !== 'house' || !d.house_id || d.status === 'retired') {
        throw new KoinosError('validation_failed', 'Only a House agent has rooms to set');
      }
      const wanted = await requireHouseRooms(tx, actor, d.house_id, body.roomIds);
      const current = (
        await tx
          .selectFrom('room_member')
          .select('room_id')
          .where('principal_id', '=', principalId)
          .where('access', '=', 'direct')
          .execute()
      ).map((r) => r.room_id);
      const removed = current.filter((r) => !wanted.includes(r));
      const added = wanted.filter((r) => !current.includes(r));
      if (removed.length > 0 && (await openTaskCount(tx, principalId, removed)) > 0) {
        throw new KoinosError('conflict', 'It is the assignee of an open task in that room', {
          current: { state: 'assignee' },
        });
      }
      if (removed.length > 0) {
        await tx
          .deleteFrom('room_member')
          .where('principal_id', '=', principalId)
          .where('access', '=', 'direct')
          .where('room_id', 'in', removed)
          .execute();
      }
      await addRows(tx, actor, principalId, added);
      await emit(tx, actor, 'agent.rooms_changed', principalId, [...removed, ...added], {
        added,
        removed,
      });
      return { status: 200, body: await getAgent(tx, actor, principalId) };
    },
  );
}

/** `POST /agents/:principalId/retire`: every version retired, every row deleted, queued replies cancelled. */
export function retireAgentCommand(
  db: Db,
  actor: Actor,
  principalId: string,
  commandKey: string,
): Promise<CommandOutcome<AgentDto>> {
  const authorize = async (d: Db): Promise<void> => {
    await loadManaged(d, actor, principalId);
  };
  return runCommand<AgentDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey,
      routeId: RETIRE_AGENT_ROUTE_ID,
      authorize,
      params: { principalId },
    },
    async (tx) => {
      const d = await loadManaged(tx, actor, principalId, true);
      if (d.status === 'retired') throw new KoinosError('conflict', 'Already retired');
      const master = await tx
        .selectFrom('room')
        .select('id')
        .where('master_agent_id', '=', principalId)
        .executeTakeFirst();
      if (master || d.template_key === 'room-master') {
        throw new KoinosError('conflict', 'A room master cannot be retired', {
          current: { state: 'master' },
        });
      }
      if ((await openTaskCount(tx, principalId)) > 0) {
        throw new KoinosError('conflict', 'It is the assignee of an open task', {
          current: { state: 'assignee' },
        });
      }
      // Run before reply request (04 Lock order).
      const queued = await tx
        .selectFrom('reply_request')
        .select('id')
        .where('agent_principal_id', '=', principalId)
        .where('state', '=', 'queued')
        .execute();
      if (queued.length > 0) {
        const runs = await tx
          .selectFrom('run')
          .select('id')
          .where(
            'reply_request_id',
            'in',
            queued.map((q) => q.id),
          )
          .where('state', '=', 'queued')
          .orderBy('id')
          .forUpdate()
          .execute();
        for (const r of runs) {
          await endRunInTx(tx, { runId: r.id, outcome: 'failed', error: 'superseded' });
        }
      }
      const rows = await tx
        .selectFrom('room_member')
        .select('room_id')
        .where('principal_id', '=', principalId)
        .execute();
      const roomIds = rows.map((r) => r.room_id);
      await lockRooms(tx, roomIds);
      const cancelled = queued.length
        ? await tx
            .updateTable('reply_request')
            .set({ state: 'cancelled' })
            .where(
              'id',
              'in',
              queued.map((q) => q.id),
            )
            .where('state', '=', 'queued')
            .returningAll()
            .execute()
        : [];
      for (const rr of cancelled) {
        await emitReplyRequestEvent(tx, rr, actor.principalId, actor.realPrincipalId);
      }
      await tx.deleteFrom('room_member').where('principal_id', '=', principalId).execute();
      await tx
        .updateTable('agent_definition')
        .set({ status: 'retired' })
        .where('principal_id', '=', principalId)
        .execute();
      await emit(tx, actor, 'agent.retired', principalId, roomIds);
      return { status: 200, body: await getAgent(tx, actor, principalId) };
    },
  );
}
