import {
  MAX_ADDRESSED_AGENTS,
  MESSAGES_DEFAULT_LIMIT,
  MESSAGES_MAX_LIMIT,
  PrincipalKind,
  PublicationState,
  RoomKind,
  type MessageDto,
  type MessagesQuery,
  type PostMessageBody,
  type PostMessageResponse,
} from '@koinos/contracts';
import { int8ToNumber, type DB, type Db, type Tx } from '@koinos/db';
import type { Selectable } from 'kysely';
import type { Actor } from '../authz/actor.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { createReplyRequests } from './reply-requests.js';
import { ensurePersonalAgent } from './personal-agent.js';
import { lockWaitingTasks, wakeWaitingTask } from '../tasks/request-input.js';
import { route, type Activation, type AgentActivation, type WaitingTask } from './router.js';
import { hasRoomRole } from '../authz/roles.js';
import { principalRefs } from '../places/principals.js';
import { authorizeRoom } from '../places/rooms.js';

export const POST_MESSAGE_ROUTE_ID = 'POST /rooms/:id/messages';

async function toDtos(
  db: Db,
  workspaceId: string,
  rows: Selectable<DB['message']>[],
  viewerId: string,
): Promise<MessageDto[]> {
  const refs = await principalRefs(
    db,
    workspaceId,
    rows.map((r) => r.author_principal_id),
  );
  // INV-10: a message written by a read-only run carries the flag for the `Read-only` label.
  const runIds = rows.flatMap((r) => (r.run_id ? [r.run_id] : []));
  const readOnlyRuns = new Set(
    runIds.length
      ? (
          await db
            .selectFrom('run')
            .select('id')
            .where('id', 'in', runIds)
            .where('read_only', '=', true)
            .execute()
        ).map((r) => r.id)
      : [],
  );
  // A released answer carries its label (10 §3): source room name, releasing owner and state.
  const pubIds = rows.flatMap((r) => (r.publication_id ? [r.publication_id] : []));
  const pubs = pubIds.length
    ? await db
        .selectFrom('publication as p')
        .innerJoin('room as sr', 'sr.id', 'p.source_room_id')
        .select(['p.id', 'p.state', 'p.released_by', 'sr.name'])
        .where('p.id', 'in', pubIds)
        .execute()
    : [];
  const releasers = await principalRefs(
    db,
    workspaceId,
    pubs.flatMap((p) => (p.released_by ? [p.released_by] : [])),
  );
  // Who may record a message as a decision: its author, or a `decision_authority` of the room.
  const authorityRooms = new Set<string>();
  for (const roomId of new Set(rows.map((r) => r.room_id))) {
    if (await hasRoomRole(db, workspaceId, roomId, viewerId, 'decision_authority')) {
      authorityRooms.add(roomId);
    }
  }
  return rows.map((r) => {
    const pub = pubs.find((p) => p.id === r.publication_id);
    const author = refs.get(r.author_principal_id);
    if (!author) throw new KoinosError('internal', 'Message author is missing');
    return {
      id: r.id,
      roomId: r.room_id,
      seq: int8ToNumber(r.seq),
      author,
      realPrincipalId: r.real_principal_id,
      threadRootId: r.thread_root_id,
      replyToId: r.reply_to_id,
      body: r.body,
      addressedIds: r.addressed_ids,
      runId: r.run_id,
      readOnly: r.run_id !== null && readOnlyRuns.has(r.run_id),
      aboutRoomId: r.about_room_id,
      publicationId: r.publication_id,
      release: pub
        ? {
            publicationId: pub.id,
            sourceRoomName: pub.name,
            releasedBy: pub.released_by ? (releasers.get(pub.released_by) ?? null) : null,
            state: PublicationState.parse(pub.state),
          }
        : null,
      viewerCan: {
        recordDecision:
          author.kind === 'user' &&
          (r.author_principal_id === viewerId || authorityRooms.has(r.room_id)),
      },
      createdAt: r.created_at.toISOString(),
    };
  });
}

async function requireMessageInRoom(tx: Tx, roomId: string, messageId: string): Promise<void> {
  const found = await tx
    .selectFrom('message')
    .select('id')
    .where('id', '=', messageId)
    .where('room_id', '=', roomId)
    .executeTakeFirst();
  if (!found) throw new KoinosError('validation_failed', 'Referenced message is not in this room');
}

/**
 * Posts a message in the caller's transaction. The author is the actor, never a body field.
 * `message.seq` is the `seq` of its `message.created` event. Addressed IDs must be agents in the
 * room; with no agents yet (S1 adds them and the router) any non-empty list fails.
 */
export async function postMessage(
  tx: Tx,
  actor: Actor,
  roomId: string,
  body: PostMessageBody,
): Promise<PostMessageResponse> {
  await authorizeRoom(tx, actor, roomId, 'room.post');
  const room = await tx
    .selectFrom('room')
    .selectAll()
    .where('id', '=', roomId)
    .executeTakeFirstOrThrow();
  const addressedIds = body.addressedIds ?? [];
  if (addressedIds.length > MAX_ADDRESSED_AGENTS) {
    throw new KoinosError(
      'validation_failed',
      `A message can address at most ${MAX_ADDRESSED_AGENTS} agents`,
    );
  }
  if (addressedIds.length > 0) {
    // Every named ID must be an agent of this room (member or master), whichever rule decides.
    const agents = await tx
      .selectFrom('principal as p')
      .select('p.id')
      .where('p.workspace_id', '=', actor.workspaceId)
      .where('p.kind', 'in', ['agent', 'external_agent'])
      .where('p.id', 'in', addressedIds)
      .where((eb) =>
        eb.or([
          eb('p.id', '=', room.master_agent_id ?? crypto.randomUUID()),
          eb.exists(
            eb
              .selectFrom('room_member as m')
              .select('m.principal_id')
              .whereRef('m.principal_id', '=', 'p.id')
              .where('m.room_id', '=', roomId),
          ),
        ]),
      )
      .execute();
    if (agents.length !== new Set(addressedIds).size) {
      throw new KoinosError('validation_failed', 'Addressed agents must be members of this room');
    }
  }
  if (body.aboutRoomId) {
    // INV-06: the author must be able to read the room a Home message is about.
    await authorizeRoom(tx, actor, body.aboutRoomId, 'room.read');
  }
  if (body.replyToId) await requireMessageInRoom(tx, roomId, body.replyToId);
  if (body.threadRootId) await requireMessageInRoom(tx, roomId, body.threadRootId);

  // Lock order (04): a task this reply may wake is locked before the first event write takes the room.
  const waitingTasks =
    body.threadRootId && actor.kind === 'user'
      ? await lockWaitingTasks(tx, {
          workspaceId: actor.workspaceId,
          roomId,
          threadRootId: body.threadRootId,
          authorId: actor.principalId,
        })
      : [];
  const messageId = crypto.randomUUID();
  const event = await appendEvent(tx, {
    workspaceId: actor.workspaceId,
    roomId,
    kind: 'message.created',
    subjectKind: 'message',
    subjectId: messageId,
    actorPrincipalId: actor.principalId,
    realPrincipalId: actor.realPrincipalId,
    payload: { messageId },
  });
  const row = await tx
    .insertInto('message')
    .values({
      id: messageId,
      workspace_id: actor.workspaceId,
      room_id: roomId,
      seq: event.seq,
      author_principal_id: actor.principalId,
      real_principal_id: actor.realPrincipalId,
      thread_root_id: body.threadRootId ?? null,
      reply_to_id: body.replyToId ?? null,
      body: body.body,
      addressed_ids: addressedIds,
      about_room_id: room.kind === 'home' ? (body.aboutRoomId ?? null) : null,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  const [message] = await toDtos(tx, actor.workspaceId, [row], actor.principalId);
  if (!message) throw new KoinosError('internal', 'Message was not stored');
  const routed = await routeMessage(tx, actor, room, message, waitingTasks);
  const activations = routed.filter((a): a is AgentActivation => 'agentId' in a);
  for (const a of routed) {
    if (!('wakeTaskId' in a)) continue;
    const woken = await tx
      .selectFrom('task')
      .selectAll()
      .where('id', '=', a.wakeTaskId)
      .executeTakeFirstOrThrow();
    await wakeWaitingTask(tx, woken, actor, messageId);
  }
  const activated = activations.map((a) => a.agentId);
  if (activated.join() !== addressedIds.join()) {
    // `addressed_ids` holds the agents the router activated (08 §1).
    await tx
      .updateTable('message')
      .set({ addressed_ids: activated })
      .where('id', '=', messageId)
      .execute();
    message.addressedIds = activated;
  }
  const replyRequests = await createReplyRequests(tx, actor, {
    roomId,
    messageId,
    activations,
  });
  return { message, replyRequests };
}

/** `POST /rooms/:id/messages` as an idempotent command (INV-24): replays return the stored 201. */
export function postMessageCommand(
  db: Db,
  actor: Actor,
  roomId: string,
  body: PostMessageBody,
): Promise<CommandOutcome<PostMessageResponse>> {
  return runCommand<PostMessageResponse>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: POST_MESSAGE_ROUTE_ID,
      authorize: async (d) => {
        await authorizeRoom(d, actor, roomId, 'room.post');
      },
      params: { id: roomId },
      body,
    },
    async (tx) => ({ status: 201, body: await postMessage(tx, actor, roomId, body) }),
  );
}

/** History page, oldest first within the page; `before` is a `seq` exclusive upper bound. */
export async function listMessages(
  db: Db,
  actor: Actor,
  roomId: string,
  query: Partial<MessagesQuery> = {},
): Promise<MessageDto[]> {
  await authorizeRoom(db, actor, roomId, 'room.read');
  const limit = Math.min(Math.max(query.limit ?? MESSAGES_DEFAULT_LIMIT, 1), MESSAGES_MAX_LIMIT);
  let q = db.selectFrom('message').selectAll().where('room_id', '=', roomId);
  if (query.before !== undefined) q = q.where('seq', '<', String(query.before));
  if (query.threadRootId) {
    q = q.where((eb) =>
      eb.or([eb('thread_root_id', '=', query.threadRootId!), eb('id', '=', query.threadRootId!)]),
    );
  }
  const rows = await q.orderBy('seq', 'desc').limit(limit).execute();
  return toDtos(db, actor.workspaceId, rows.reverse(), actor.principalId);
}

/** Loads the room snapshot the pure router needs and runs it (R1, R2). */
async function routeMessage(
  tx: Tx,
  actor: Actor,
  room: Selectable<DB['room']>,
  message: MessageDto,
  waitingTasks: readonly WaitingTask[],
): Promise<Activation[]> {
  const members = await tx
    .selectFrom('room_member as m')
    .innerJoin('principal as p', (j) =>
      j.onRef('p.id', '=', 'm.principal_id').onRef('p.workspace_id', '=', 'm.workspace_id'),
    )
    .select(['p.id', 'p.kind'])
    .where('m.room_id', '=', room.id)
    .execute();
  // 08 R1, R2 (D24): a helper (scope `task`) is never activated by a message, so it is neither a member the
  // router counts nor an agent a message can name.
  const helpers = new Set(
    members.length === 0
      ? []
      : (
          await tx
            .selectFrom('agent_definition')
            .select('principal_id')
            .where('scope', '=', 'task')
            .where(
              'principal_id',
              'in',
              members.map((m) => m.id),
            )
            .execute()
        ).map((d) => d.principal_id),
  );
  let replyToAuthor: { id: string; kind: PrincipalKind } | null = null;
  if (message.replyToId) {
    const parent = await tx
      .selectFrom('message as m')
      .innerJoin('principal as p', 'p.id', 'm.author_principal_id')
      .select(['p.id', 'p.kind'])
      .where('m.id', '=', message.replyToId)
      .executeTakeFirst();
    if (parent && !helpers.has(parent.id)) {
      replyToAuthor = { id: parent.id, kind: PrincipalKind.parse(parent.kind) };
    }
  }
  const isHomeOwner = room.kind === 'home' && room.owner_principal_id === actor.principalId;
  const personalAgentId =
    isHomeOwner && room.owner_principal_id
      ? await ensurePersonalAgent(tx, {
          workspaceId: actor.workspaceId,
          ownerPrincipalId: room.owner_principal_id,
          homeRoomId: room.id,
        })
      : null;
  return route(
    {
      authorId: actor.principalId,
      authorKind: actor.kind,
      addressedIds: message.addressedIds.filter((id) => !helpers.has(id)),
      replyToAuthor,
      threadRootId: message.threadRootId,
    },
    {
      kind: RoomKind.parse(room.kind),
      ownerId: room.owner_principal_id,
      masterAgentId: room.master_agent_id,
      // Ruling 2 on #24: the effective controller is the controller, else the lead.
      controllerId: room.controller_principal_id ?? room.lead_principal_id,
      members: members
        .filter((m) => !helpers.has(m.id))
        .map((m) => ({ principalId: m.id, kind: PrincipalKind.parse(m.kind) })),
      personalAgentId,
    },
    waitingTasks,
  );
}
