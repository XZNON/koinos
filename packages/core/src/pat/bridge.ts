import type { GetOutput, PatGetInput, PatReplyInput, ReplyOutput } from '@koinos/contracts';
import { int8ToNumber, type Db, type Tx } from '@koinos/db';
import { runCommand } from '../commands/receipts.js';
import { wrapUntrusted } from '../compiler/render.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { authorizeRoom } from '../authz/load.js';
import { listNotifications } from '../notifications/read.js';
import { getRoom, listRooms } from '../places/rooms.js';
import { getTask, listMyTasks, listTasks } from '../tasks/read.js';
import { getArtifact } from '../sends/artifacts.js';
import { getDecision } from '../decisions/read.js';
import { getPublicationDto } from '../releases/read.js';
import type { PatAuth } from './token.js';

const DEFAULT_LIMIT = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = (): KoinosError => new KoinosError('not_found', 'Not found');

function splitOnce(text: string, sep: string): [string, string] {
  const i = text.indexOf(sep);
  return i < 0 ? [text, ''] : [text.slice(0, i), text.slice(i + 1)];
}

const list = (
  ref: string,
  kind: string,
  items: { ref: string; title: string }[],
  extra: Partial<GetOutput> = {},
): GetOutput => ({
  ref,
  kind,
  revision: null,
  markdown: items.map((i) => `- ${i.ref}: ${i.title}`).join('\n'),
  items,
  ...extra,
});

interface MessagePageRow {
  id: string;
  seq: string;
  body: string;
}

function messagePage(ref: string, kind: string, rows: MessagePageRow[], limit: number): GetOutput {
  const shown = rows.slice(0, limit);
  const last = shown[shown.length - 1];
  return {
    ref,
    kind,
    revision: null,
    markdown: shown.map((r) => `[src:message:${r.id}@1]\n${wrapUntrusted(r.body)}`).join('\n\n'),
    items: shown.map((r) => ({
      ref: `message:${r.id}`,
      title: wrapUntrusted(r.body.slice(0, 80)),
    })),
    ...(rows.length > limit && last ? { next_after: int8ToNumber(last.seq) } : {}),
  };
}

/**
 * `get` for a PAT (07): the person's own reads, checked exactly like their HTTP reads (INV-02,
 * INV-04). The agent is only the label; an unreadable or missing resource is the same `not_found`.
 * `context` is run-only. `artifact:`, `decision:` and `publication:` use the person's own HTTP readers.
 */
export async function patGet(db: Db, auth: PatAuth, input: PatGetInput): Promise<GetOutput> {
  const person = auth.person;
  const ref = input.ref;
  const limit = input.limit ?? DEFAULT_LIMIT;
  const after = String(input.after ?? 0);

  if (ref === 'rooms') {
    const rooms = await listRooms(db, person);
    return list(
      ref,
      'rooms',
      rooms.map((r) => ({ ref: `room:${r.id}`, title: wrapUntrusted(r.name) })),
    );
  }
  if (ref === 'tasks:mine') {
    const tasks = await listMyTasks(db, person);
    return list(
      ref,
      'tasks',
      tasks.map((t) => ({ ref: `task:${t.id}`, title: `${wrapUntrusted(t.title)} [${t.status}]` })),
    );
  }
  if (ref === 'inbox') {
    const inbox = await listNotifications(db, person);
    return list(
      ref,
      'inbox',
      inbox.items.map((n) => ({
        ref: `${n.subjectKind}:${n.subjectId}`,
        title: `P${n.priority} ${n.kind}${n.roomName ? ` in ${wrapUntrusted(n.roomName)}` : ''} [${n.state}]`,
      })),
    );
  }

  const [kind, rest] = splitOnce(ref, ':');
  if (kind === 'room' && UUID.test(rest.slice(0, 36))) {
    const roomId = rest.slice(0, 36);
    const suffix = rest.slice(36);
    if (suffix === '') {
      const room = await getRoom(db, person, roomId);
      return {
        ref,
        kind: 'room',
        revision: null,
        markdown: wrapUntrusted(room.name),
        items: [
          { ref: `room:${roomId}/messages`, title: 'Messages' },
          { ref: `room:${roomId}/tasks`, title: 'Tasks' },
        ],
      };
    }
    if (suffix === '/messages') {
      await authorizeRoom(db, person, roomId, 'room.read');
      const rows = await db
        .selectFrom('message')
        .select(['id', 'seq', 'body'])
        .where('workspace_id', '=', person.workspaceId)
        .where('room_id', '=', roomId)
        .where('seq', '>', after)
        .orderBy('seq')
        .limit(limit + 1)
        .execute();
      return messagePage(ref, 'messages', rows, limit);
    }
    if (suffix === '/tasks') {
      const tasks = await listTasks(db, person, roomId);
      return list(
        ref,
        'tasks',
        tasks.map((t) => ({
          ref: `task:${t.id}`,
          title: `${wrapUntrusted(t.title)} [${t.status}]`,
        })),
      );
    }
  }
  if ((kind === 'message' || kind === 'thread') && UUID.test(rest)) {
    const m = await db
      .selectFrom('message')
      .select(['id', 'room_id', 'body', 'thread_root_id'])
      .where('id', '=', rest)
      .where('workspace_id', '=', person.workspaceId)
      .executeTakeFirst();
    if (!m) throw notFound();
    await authorizeRoom(db, person, m.room_id, 'room.read');
    if (kind === 'message') {
      return { ref, kind: 'message', revision: 1, markdown: wrapUntrusted(m.body) };
    }
    const root = m.thread_root_id ?? m.id;
    const rows = await db
      .selectFrom('message')
      .select(['id', 'seq', 'body'])
      .where('workspace_id', '=', person.workspaceId)
      .where('room_id', '=', m.room_id)
      .where((eb) => eb.or([eb('id', '=', root), eb('thread_root_id', '=', root)]))
      .where('seq', '>', after)
      .orderBy('seq')
      .limit(limit + 1)
      .execute();
    return messagePage(ref, 'thread', rows, limit);
  }
  if (kind === 'task' && UUID.test(rest)) {
    const t = await getTask(db, person, rest);
    const text = `${t.title} [${t.status}]\n\n${t.brief}\n\nExpected result: ${t.expectedResult}`;
    return { ref, kind: 'task', revision: null, markdown: wrapUntrusted(text) };
  }
  if (kind === 'artifact') {
    const [id, rev] = rest.split('@');
    if (id && UUID.test(id) && (rev === undefined || /^[1-9][0-9]{0,8}$/.test(rev))) {
      const a = await getArtifact(db, person, id, rev === undefined ? undefined : Number(rev));
      return {
        ref,
        kind: 'artifact',
        revision: a.revision.revNo,
        markdown: `${wrapUntrusted(a.title)}\n\n${wrapUntrusted(a.revision.body)}`,
      };
    }
  }
  if (kind === 'decision' && UUID.test(rest)) {
    const d = await getDecision(db, person, rest);
    const head = d.head;
    const text = head
      ? `${d.key} (revision ${head.revNo}): ${head.value}${head.rationale ? `\n\nWhy: ${head.rationale}` : ''}`
      : `${d.key}: no approved revision yet`;
    return { ref, kind: 'decision', revision: d.headRevNo, markdown: wrapUntrusted(text) };
  }
  if (kind === 'publication' && UUID.test(rest)) {
    // A publication is read by the people of its source room (any state) and, once released, by
    // readers of its audience room; anything else is the same not_found as a missing one (INV-04).
    const row = await db
      .selectFrom('publication')
      .select(['source_room_id', 'audience_room_id', 'state'])
      .where('id', '=', rest)
      .where('workspace_id', '=', person.workspaceId)
      .executeTakeFirst();
    if (!row) throw notFound();
    const readable = async (roomId: string): Promise<boolean> =>
      authorizeRoom(db, person, roomId, 'room.read').then(
        () => true,
        () => false,
      );
    const ok =
      (await readable(row.source_room_id)) ||
      (row.state === 'released' && (await readable(row.audience_room_id)));
    if (!ok) throw notFound();
    const p = await getPublicationDto(db, person, rest);
    return { ref, kind: 'publication', revision: 1, markdown: wrapUntrusted(p.body) };
  }
  throw notFound();
}

async function requireMessageInRoom(tx: Tx, roomId: string, messageId: string): Promise<void> {
  const m = await tx
    .selectFrom('message')
    .select('id')
    .where('id', '=', messageId)
    .where('room_id', '=', roomId)
    .executeTakeFirst();
  if (!m) throw notFound();
}

/**
 * `reply` for a PAT (07): the person needs `direct` access to the room (`room.post`); the message
 * is written by the agent ("<agent> for <person>"). Receipt key `(agent, command_key)` (INV-24).
 * An agent's message activates nobody (INV-08): the router is not called.
 */
export async function patReply(db: Db, auth: PatAuth, input: PatReplyInput): Promise<ReplyOutput> {
  const result = await runCommand<ReplyOutput>(
    db,
    {
      principalId: auth.agent.principalId,
      commandKey: input.command_key,
      routeId: 'mcp pat reply',
      authorize: async (d) => {
        await authorizeRoom(d, auth.person, input.room_id, 'room.post');
      },
      body: {
        room_id: input.room_id,
        body: input.body,
        reply_to_id: input.reply_to_id ?? null,
        thread_root_id: input.thread_root_id ?? null,
      },
    },
    async (tx) => {
      if (input.reply_to_id) await requireMessageInRoom(tx, input.room_id, input.reply_to_id);
      if (input.thread_root_id) await requireMessageInRoom(tx, input.room_id, input.thread_root_id);
      const parent = input.reply_to_id
        ? await tx
            .selectFrom('message')
            .select('thread_root_id')
            .where('id', '=', input.reply_to_id)
            .executeTakeFirst()
        : undefined;
      const threadRoot =
        input.thread_root_id ??
        (input.reply_to_id ? (parent?.thread_root_id ?? input.reply_to_id) : null);
      const messageId = crypto.randomUUID();
      const event = await appendEvent(tx, {
        workspaceId: auth.workspaceId,
        roomId: input.room_id,
        kind: 'message.created',
        subjectKind: 'message',
        subjectId: messageId,
        actorPrincipalId: auth.agent.principalId,
        realPrincipalId: auth.agent.principalId,
        payload: { messageId },
      });
      await tx
        .insertInto('message')
        .values({
          id: messageId,
          workspace_id: auth.workspaceId,
          room_id: input.room_id,
          seq: event.seq,
          author_principal_id: auth.agent.principalId,
          real_principal_id: auth.agent.principalId,
          thread_root_id: threadRoot,
          reply_to_id: input.reply_to_id ?? null,
          body: input.body,
          addressed_ids: [],
        })
        .execute();
      return { status: 200, body: { message_id: messageId, seq: event.seq } };
    },
  );
  return result.body;
}
