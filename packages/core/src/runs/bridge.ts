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

async function readTask(db: Db, workspaceId: string, id: string) {
  return db
    .selectFrom('task as t')
    .leftJoin('principal as p', 'p.id', 't.assignee_principal_id')
    .select([
      't.version',
      't.kind',
      't.title',
      't.brief',
      't.expected_result',
      't.status',
      't.outcome',
      't.result',
      'p.display_name as assignee_name',
    ])
    .where('t.id', '=', id)
    .where('t.workspace_id', '=', workspaceId)
    .where('t.kind', '<>', 'ask')
    .executeTakeFirst();
}

function taskText(t: NonNullable<Awaited<ReturnType<typeof readTask>>>): string {
  const r = (t.result ?? {}) as { summary?: unknown; details?: unknown; evidenceRefs?: unknown };
  const str = (v: unknown): string => (typeof v === 'string' ? v : '');
  const refs = Array.isArray(r.evidenceRefs)
    ? r.evidenceRefs.filter((x) => typeof x === 'string')
    : [];
  return [
    `Task (${t.kind}), status ${t.status}${t.outcome ? `, outcome ${t.outcome}` : ''}`,
    `Title: ${t.title}`,
    `Assignee: ${t.assignee_name ?? 'none'}`,
    `Brief: ${t.brief}`,
    `Expected result: ${t.expected_result}`,
    t.result
      ? `Result: ${str(r.summary)}${str(r.details) ? `\n\n${str(r.details)}` : ''}`
      : 'Result: none yet',
    ...(refs.length ? [`Evidence: ${refs.join('; ')}`] : []),
  ].join('\n');
}

/**
 * `get` for a run token (07). Reads are limited to the run's manifest sources, which already passed
 * I-1 for the run's audience at compile time (INV-05, INV-06); every other ref is `not_found`,
 * indistinguishable from a random ID (INV-04).
 */
export async function bridgeGet(db: Db, auth: RunAuth, input: GetInput): Promise<GetOutput> {
  try {
    return await getFromManifest(db, auth, input);
  } catch (e) {
    // A denied read is counted for "Why?" (ruling 11 on #45): a number only, never an ID or title.
    if (e instanceof KoinosError && e.code === 'not_found') {
      await db
        .updateTable('run')
        .set({ denied_read_count: sql`denied_read_count + 1` })
        .where('id', '=', auth.runId)
        .execute();
    }
    throw e;
  }
}

async function getFromManifest(db: Db, auth: RunAuth, input: GetInput): Promise<GetOutput> {
  const manifest = await db
    .selectFrom('manifest')
    .select(['sources', 'context', 'decision_revision_ids', 'publication_ids'])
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
  // Ruling 14 on #45: a publication is served only when this run's manifest lists it and it is
  // still `released` to the run's audience room at read time (withdrawn or source_updated: not_found).
  if (kind === 'publication' && UUID.test(rest)) {
    const listed = (manifest.sources as unknown as StoredSource[]).some(
      (s) => s.kind === 'publication' && s.id === rest,
    );
    const p = listed
      ? await db
          .selectFrom('publication')
          .select('body')
          .where('id', '=', rest)
          .where('workspace_id', '=', auth.workspaceId)
          .where('audience_room_id', '=', auth.audienceRoomId)
          .where('state', '=', 'released')
          .executeTakeFirst()
      : undefined;
    if (!p) throw notFound();
    return { ref, kind: 'publication', revision: 1, markdown: wrapUntrusted(p.body) };
  }
  // A task is served only when this run's manifest lists it (I-1 passed at compile time). `ask` tasks
  // and their results are never served (INV-08).
  if (kind === 'task' && UUID.test(rest)) {
    const listed = (manifest.sources as unknown as StoredSource[]).some(
      (s) => s.kind === 'task' && s.id === rest,
    );
    const t = listed ? await readTask(db, auth.workspaceId, rest) : undefined;
    if (!t) throw notFound();
    const text = taskText(t);
    const start = (input.after ?? 0) * CONTEXT_PAGE_CHARS;
    const more = start + CONTEXT_PAGE_CHARS < text.length;
    return {
      ref,
      kind: 'task',
      revision: t.version,
      markdown: wrapUntrusted(text.slice(start, start + CONTEXT_PAGE_CHARS)),
      ...(more ? { next_after: (input.after ?? 0) + 1 } : {}),
    };
  }
  // A draft is served only when this run's manifest lists it and it still lives in the run's audience
  // room; anything else is `not_found`. The head is read now, so a revision saved after compile is
  // served as the head (`save_draft` needs the current head); `@<rev_no>` names any revision.
  if (kind === 'artifact') {
    const at = rest.indexOf('@');
    const artifactId = at < 0 ? rest : rest.slice(0, at);
    const revText = at < 0 ? undefined : rest.slice(at + 1);
    const revNo = revText === undefined ? undefined : Number(revText);
    const validRev = revText === undefined || /^[1-9][0-9]{0,8}$/.test(revText);
    const listed = (manifest.sources as unknown as StoredSource[]).some(
      (s) => s.kind === 'artifact' && s.id === artifactId,
    );
    if (!listed || !validRev || !UUID.test(artifactId)) throw notFound();
    const a = await db
      .selectFrom('artifact')
      .select(['title', 'head_rev_no'])
      .where('id', '=', artifactId)
      .where('workspace_id', '=', auth.workspaceId)
      .where('room_id', '=', auth.audienceRoomId)
      .executeTakeFirst();
    const r = a
      ? await db
          .selectFrom('artifact_revision as r')
          .innerJoin('principal as p', 'p.id', 'r.author_principal_id')
          .select([
            'r.rev_no',
            'r.body',
            'r.stale',
            'r.cites_publication_ids',
            'p.display_name as author_name',
          ])
          .where('r.artifact_id', '=', artifactId)
          .where('r.rev_no', '=', revNo ?? a.head_rev_no)
          .executeTakeFirst()
      : undefined;
    if (!a || !r) throw notFound();
    // A revision citing a publication this run's manifest does not carry (one saved after compile) is
    // not served: its cites would be missing from the run's effective cites (INV-14). No write here.
    const carried = new Set(manifest.publication_ids);
    if (!r.cites_publication_ids.every((id) => carried.has(id))) throw notFound();
    // The ID and revision numbers are Koinos' words and stay outside `<untrusted>`.
    const header = `Draft ${artifactId}, revision ${r.rev_no}, head revision ${a.head_rev_no}, ${r.stale ? 'stale' : 'not stale'}.`;
    const text = `Title: ${a.title}\nAuthor: ${r.author_name}\n${r.body}`;
    const start = (input.after ?? 0) * CONTEXT_PAGE_CHARS;
    const more = start + CONTEXT_PAGE_CHARS < text.length;
    return {
      ref,
      kind: 'artifact',
      revision: r.rev_no,
      markdown: `${header}\n${wrapUntrusted(text.slice(start, start + CONTEXT_PAGE_CHARS))}`,
      ...(more ? { next_after: (input.after ?? 0) + 1 } : {}),
    };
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
    if (suffix === '/tasks') {
      const ids = (manifest.sources as unknown as StoredSource[])
        .filter((s) => s.kind === 'task')
        .map((s) => s.id);
      const offset = input.after ?? 0;
      const rows =
        ids.length === 0
          ? []
          : await db
              .selectFrom('task')
              .select(['id', 'title', 'status'])
              .where('workspace_id', '=', auth.workspaceId)
              .where('output_room_id', '=', auth.audienceRoomId)
              .where('kind', '<>', 'ask')
              .where('id', 'in', ids)
              .orderBy('updated_at', 'desc')
              .orderBy('id', 'desc')
              .offset(offset)
              .limit(limit + 1)
              .execute();
      const shown = rows.slice(0, limit);
      return {
        ref,
        kind: 'tasks',
        revision: null,
        markdown: shown.map((r) => `${r.status}: ${wrapUntrusted(r.title)}`).join('\n'),
        items: shown.map((r) => ({
          ref: `task:${r.id}`,
          title: wrapUntrusted(r.title.slice(0, 80)),
        })),
        ...(rows.length > limit ? { next_after: offset + limit } : {}),
      };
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
        .select('id')
        .where('id', '=', auth.audienceRoomId)
        .where('workspace_id', '=', auth.workspaceId)
        .executeTakeFirst();
      if (!room) throw notFound();
      // Q4 on #36: `reply` skips the control-generation check. A control change must not leave the
      // person who asked without an answer (a read-only run may reply without control). The run token
      // above must still be live (INV-30); every other mutating tool keeps the check (INV-22).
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
        payload: { messageId, ...(run.read_only ? { readOnly: true } : {}) },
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
