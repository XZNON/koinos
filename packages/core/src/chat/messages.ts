import {
  MAX_ADDRESSED_AGENTS,
  MESSAGES_DEFAULT_LIMIT,
  MESSAGES_MAX_LIMIT,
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
import { principalRefs } from '../places/principals.js';
import { authorizeRoom } from '../places/rooms.js';

export const POST_MESSAGE_ROUTE_ID = 'POST /rooms/:id/messages';

async function toDtos(
  db: Db,
  workspaceId: string,
  rows: Selectable<DB['message']>[],
): Promise<MessageDto[]> {
  const refs = await principalRefs(
    db,
    workspaceId,
    rows.map((r) => r.author_principal_id),
  );
  return rows.map((r) => {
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
      publicationId: r.publication_id,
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
  const addressedIds = body.addressedIds ?? [];
  if (addressedIds.length > MAX_ADDRESSED_AGENTS) {
    throw new KoinosError(
      'validation_failed',
      `A message can address at most ${MAX_ADDRESSED_AGENTS} agents`,
    );
  }
  if (addressedIds.length > 0) {
    const agents = await tx
      .selectFrom('room_member as m')
      .innerJoin('principal as p', (j) =>
        j.onRef('p.id', '=', 'm.principal_id').onRef('p.workspace_id', '=', 'm.workspace_id'),
      )
      .select('p.id')
      .where('m.room_id', '=', roomId)
      .where('p.kind', 'in', ['agent', 'external_agent'])
      .where('p.id', 'in', addressedIds)
      .execute();
    if (agents.length !== new Set(addressedIds).size) {
      throw new KoinosError('validation_failed', 'Addressed agents must be members of this room');
    }
  }
  if (body.replyToId) await requireMessageInRoom(tx, roomId, body.replyToId);
  if (body.threadRootId) await requireMessageInRoom(tx, roomId, body.threadRootId);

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
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  const [message] = await toDtos(tx, actor.workspaceId, [row]);
  if (!message) throw new KoinosError('internal', 'Message was not stored');
  // The router (S1) creates reply requests here, in the same transaction.
  return { message, replyRequests: [] };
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
  return toDtos(db, actor.workspaceId, rows.reverse());
}
