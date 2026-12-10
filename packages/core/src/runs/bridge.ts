import { sql } from 'kysely';
import type { GetInput, GetOutput, ReplyInput, ReplyOutput } from '@koinos/contracts';
import { int8ToNumber, type Db } from '@koinos/db';
import { runCommand } from '../commands/receipts.js';
import { wrapUntrusted } from '../compiler/render.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import type { RunAuth } from './token.js';

/** Characters of `context.md` per `get(ref: "context")` page. */
export const CONTEXT_PAGE_CHARS = 12_000;
const DEFAULT_LIMIT = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const notFound = (): KoinosError => new KoinosError('not_found', 'Not found');

interface StoredSource {
  kind: string;
  id: string;
}

/** The model route a run pinned through its agent definition (the gateway resolves it, INV-28). */
export async function runModelRoute(db: Db, auth: RunAuth): Promise<string> {
  const row = await db
    .selectFrom('agent_definition')
    .select('model_route')
    .where('id', '=', auth.agentDefinitionId)
    .executeTakeFirstOrThrow();
  return row.model_route;
}

function splitOnce(text: string, sep: string): [string, string] {
  const i = text.indexOf(sep);
  return i < 0 ? [text, ''] : [text.slice(0, i), text.slice(i + 1)];
}

interface PageRow {
  id: string;
  seq: string;
  body: string;
}

function page(ref: string, kind: string, rows: PageRow[], limit: number): GetOutput {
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
 * `get` for a run token (07). Reads are limited to the run's manifest sources, which already passed
 * I-1 for the run's audience at compile time (INV-05, INV-06); every other ref is `not_found`,
 * indistinguishable from a random ID (INV-04).
 */
export async function bridgeGet(db: Db, auth: RunAuth, input: GetInput): Promise<GetOutput> {
  const manifest = await db
    .selectFrom('manifest')
    .select(['sources', 'context', 'decision_revision_ids'])
    .where('run_id', '=', auth.runId)
    .where('workspace_id', '=', auth.workspaceId)
    .executeTakeFirst();
  if (!manifest) throw notFound();
  const sourceIds = (manifest.sources as unknown as StoredSource[])
    .filter((s) => s.kind === 'message')
    .map((s) => s.id);
  const ref = input.ref;
  const limit = input.limit ?? DEFAULT_LIMIT;
  const after = String(input.after ?? 0);

  if (ref === 'context') {
    const pageNo = input.after ?? 0;
    const start = pageNo * CONTEXT_PAGE_CHARS;
    const more = start + CONTEXT_PAGE_CHARS < manifest.context.length;
    return {
      ref,
      kind: 'context',
      revision: null,
      markdown: manifest.context.slice(start, start + CONTEXT_PAGE_CHARS),
      ...(more ? { next_after: pageNo + 1 } : {}),
    };
  }

  const [kind, rest] = splitOnce(ref, ':');
  if (kind === 'message' && UUID.test(rest) && sourceIds.includes(rest)) {
    const m = await db
      .selectFrom('message')
      .select('body')
      .where('id', '=', rest)
      .where('workspace_id', '=', auth.workspaceId)
      .executeTakeFirst();
    if (!m) throw notFound();
    return { ref, kind: 'message', revision: 1, markdown: wrapUntrusted(m.body) };
  }
  if (kind === 'decision' && UUID.test(rest)) {
    // Only an approved head that is a source of this run's manifest (already I-1 checked at compile
    // time); any other decision is indistinguishable from a random ID (INV-04).
    const head = await db
      .selectFrom('decision_revision as r')
      .innerJoin('decision as d', 'd.id', 'r.decision_id')
      .select(['d.key', 'r.rev_no', 'r.value', 'r.rationale'])
      .where('d.id', '=', rest)
      .where('d.workspace_id', '=', auth.workspaceId)
      .where('r.status', '=', 'approved')
      .where('r.id', '=', sql<string>`ANY(${manifest.decision_revision_ids}::uuid[])`)
      .executeTakeFirst();
    if (!head) throw notFound();
    const text = `${head.key} (revision ${head.rev_no}): ${head.value}${head.rationale ? `\n\nWhy: ${head.rationale}` : ''}`;
    return { ref, kind: 'decision', revision: head.rev_no, markdown: wrapUntrusted(text) };
  }
  if (kind === 'thread' && UUID.test(rest) && sourceIds.includes(rest)) {
    const rows = await db
      .selectFrom('message')
      .select(['id', 'seq', 'body'])
      .where('workspace_id', '=', auth.workspaceId)
      .where('id', 'in', sourceIds)
      .where((eb) => eb.or([eb('id', '=', rest), eb('thread_root_id', '=', rest)]))
      .where('seq', '>', after)
      .orderBy('seq')
      .limit(limit + 1)
      .execute();
    return page(ref, 'thread', rows, limit);
  }
  if (
    kind === 'room' &&
    UUID.test(rest.slice(0, 36)) &&
    rest.slice(0, 36) === auth.audienceRoomId
  ) {
    const suffix = rest.slice(36);
    if (suffix === '') {
      const room = await db
        .selectFrom('room')
        .select('name')
        .where('id', '=', auth.audienceRoomId)
        .where('workspace_id', '=', auth.workspaceId)
        .executeTakeFirst();
      if (!room) throw notFound();
      return { ref, kind: 'room', revision: null, markdown: wrapUntrusted(room.name) };
    }
    if (suffix === '/messages') {
      const rows = await db
        .selectFrom('message')
        .select(['id', 'seq', 'body'])
        .where('workspace_id', '=', auth.workspaceId)
        .where('room_id', '=', auth.audienceRoomId)
        .where('id', 'in', sourceIds)
        .where('seq', '>', after)
        .orderBy('seq')
        .limit(limit + 1)
        .execute();
      return page(ref, 'messages', rows, limit);
    }
  }
  throw notFound();
}

/**
 * `reply` for a run token (07): writes one message into the run's audience room, attached to the
 * request's message and its thread, with `run_id` set. One transaction with its event (INV-23);
 * idempotent on the JSON-RPC request ID (INV-24). The run row is locked, so a reply cannot land
 * after the run ended.
 */
export async function bridgeReply(
  db: Db,
  auth: RunAuth,
  input: ReplyInput,
  callId: string | number,
): Promise<ReplyOutput> {
  const result = await runCommand<ReplyOutput>(
    db,
    {
      principalId: auth.agentPrincipalId,
      commandKey: `run:${auth.runId}:${String(callId)}`,
      routeId: 'mcp reply',
      authorize: async () => {},
      body: { body: input.body },
    },
    async (tx) => {
      const run = await tx
        .selectFrom('run')
        .select([
          'state',
          'token_revoked_at',
          'control_generation',
          'read_only',
          'reply_request_id',
          'task_id',
        ])
        .where('id', '=', auth.runId)
        .forUpdate()
        .executeTakeFirst();
      if (
        !run ||
        run.token_revoked_at ||
        !['starting', 'running', 'paused_provider'].includes(run.state)
      ) {
        throw new KoinosError('unauthenticated', 'The run has ended');
      }
      const room = await tx
        .selectFrom('room')
        .select('control_generation')
        .where('id', '=', auth.audienceRoomId)
        .where('workspace_id', '=', auth.workspaceId)
        .executeTakeFirst();
      if (!room) throw notFound();
      // INV-22: a reply run compares the room's generation, an attempt run the task's.
      const task = run.task_id
        ? await tx
            .selectFrom('task')
            .select('control_generation')
            .where('id', '=', run.task_id)
            .executeTakeFirst()
        : undefined;
      const current = run.task_id ? task?.control_generation : room.control_generation;
      if (!run.read_only && run.control_generation !== current) {
        throw new KoinosError('stale_generation', 'The control changed hands during this run');
      }
      const request = run.reply_request_id
        ? await tx
            .selectFrom('reply_request as r')
            .innerJoin('message as m', 'm.id', 'r.message_id')
            .select(['r.message_id', 'm.thread_root_id'])
            .where('r.id', '=', run.reply_request_id)
            .executeTakeFirst()
        : undefined;
      const messageId = crypto.randomUUID();
      const event = await appendEvent(tx, {
        workspaceId: auth.workspaceId,
        roomId: auth.audienceRoomId,
        kind: 'message.created',
        subjectKind: 'message',
        subjectId: messageId,
        actorPrincipalId: auth.agentPrincipalId,
        realPrincipalId: auth.agentPrincipalId,
        payload: { messageId },
      });
      await tx
        .insertInto('message')
        .values({
          id: messageId,
          workspace_id: auth.workspaceId,
          room_id: auth.audienceRoomId,
          seq: event.seq,
          author_principal_id: auth.agentPrincipalId,
          real_principal_id: auth.agentPrincipalId,
          thread_root_id: request ? (request.thread_root_id ?? request.message_id) : null,
          reply_to_id: request?.message_id ?? null,
          body: input.body,
          addressed_ids: [],
          run_id: auth.runId,
        })
        .execute();
      // An agent's message activates nobody (INV-08): the router is not called.
      return { status: 200, body: { message_id: messageId, seq: event.seq } };
    },
  );
  return result.body;
}
