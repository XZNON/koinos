import type { Tx } from '@koinos/db';
import { sql } from 'kysely';
import { houseGrantHolders, roomReaders } from '../authz/audience.js';
import { KoinosError } from '../errors.js';
import { loadRoomDrafts } from './load-drafts.js';
import { loadRelatedTasks, loadRoomTasks } from './load-tasks.js';
import { attemptRunGrant, replyRunGrant } from '../tools/grant.js';
import type {
  CompileSnapshot,
  DecisionHead,
  HistoryMessage,
  ReleasedPublication,
} from './types.js';

export const HISTORY_LIMIT = 60;
export const ABOUT_ROOM_HISTORY_LIMIT = 20;
/** Thread messages before the question (the root is always kept) and room messages after it. */
export const THREAD_LIMIT = 30;
export const AFTER_LIMIT = 30;

async function threadRootOf(tx: Tx, messageId: string): Promise<string | null> {
  const row = await tx
    .selectFrom('message')
    .select('thread_root_id')
    .where('id', '=', messageId)
    .executeTakeFirst();
  return row?.thread_root_id ?? null;
}

export interface LoadedContext {
  snapshot: CompileSnapshot;
  toolGrant: string[];
  controlGeneration: number | null;
}

interface RunInput {
  id: string;
  workspace_id: string;
  agent_principal_id: string;
  agent_definition_id: string;
  acting_for_principal_id: string;
  audience_room_id: string;
  read_only: boolean;
}

/**
 * Loads the snapshot `compile` needs, with database reads only (08 §2). Audience = everyone who can
 * read the audience room now plus the run's agent and acting-for person; later membership changes do
 * not alter this run. A Home run reads only its Home plus the owner's referenced room (INV-06).
 */
export async function loadSnapshot(
  tx: Tx,
  run: RunInput,
  triggerMessageId: string | null,
  tokenBudget: number,
  taskId?: string,
  attemptNo?: number | null,
): Promise<LoadedContext> {
  const room = await tx
    .selectFrom('room')
    .selectAll()
    .where('id', '=', run.audience_room_id)
    .executeTakeFirstOrThrow();
  const definition = await tx
    .selectFrom('agent_definition')
    .selectAll()
    .where('id', '=', run.agent_definition_id)
    .executeTakeFirstOrThrow();
  const creator = definition.created_by
    ? await tx
        .selectFrom('principal')
        .select('display_name')
        .where('id', '=', definition.created_by)
        .executeTakeFirst()
    : undefined;
  const dutyHeading = creator
    ? `Duty (written by ${creator.display_name})`
    : `Duty (from template ${definition.template_key})`;
  const actingFor = await tx
    .selectFrom('principal')
    .select(['id', 'display_name'])
    .where('id', '=', run.acting_for_principal_id)
    .executeTakeFirstOrThrow();
  const trigger = triggerMessageId
    ? await tx
        .selectFrom('message')
        .selectAll()
        .where('id', '=', triggerMessageId)
        .executeTakeFirst()
    : undefined;
  if (triggerMessageId && !trigger) throw new KoinosError('internal', 'Trigger message is missing');
  const task = taskId
    ? await tx.selectFrom('task').selectAll().where('id', '=', taskId).executeTakeFirstOrThrow()
    : undefined;

  const readers = (await roomReaders(tx, [room.id])).get(room.id) ?? new Set<string>();
  const audience = new Set([...readers, run.agent_principal_id, run.acting_for_principal_id]);
  const audiencePrincipalIds = [...audience].sort();

  const toHistory = async (
    rows: { id: string; author_principal_id: string; body: string }[],
    readable: ReadonlySet<string>,
  ): Promise<HistoryMessage[]> => {
    if (rows.length === 0) return [];
    const authors = await tx
      .selectFrom('principal')
      .select(['id', 'kind', 'display_name'])
      .where('id', 'in', [...new Set(rows.map((r) => r.author_principal_id))])
      .execute();
    const byId = new Map(authors.map((a) => [a.id, a]));
    return rows.map((r) => {
      const a = byId.get(r.author_principal_id);
      return {
        id: r.id,
        authorName: a?.display_name ?? 'Unknown',
        authorKind: (a?.kind ?? 'system') as HistoryMessage['authorKind'],
        body: r.body,
        readers: readable,
      };
    });
  };

  // Reply runs split the room around the question by `seq` (08 §2 section 7). The question, its direct
  // parent and its thread are placed once, in the frame or the thread list, and left out of both room
  // lists. Release messages (`publication_id` set) are compiled through section 5, never here.
  const messageCols = ['id', 'author_principal_id', 'body'] as const;
  type MessageRow = { id: string; author_principal_id: string; body: string };
  let parentRow: MessageRow | undefined;
  let threadRows: MessageRow[] = [];
  let afterRows: MessageRow[] = [];
  let recent: MessageRow[];
  if (trigger) {
    if (trigger.reply_to_id) {
      parentRow = await tx
        .selectFrom('message')
        .select(messageCols)
        .where('id', '=', trigger.reply_to_id)
        .where('room_id', '=', room.id)
        .where('publication_id', 'is', null)
        .executeTakeFirst();
    }
    // A reply to a top-level message starts that message's thread (as the bridge does for agents).
    const rootId =
      trigger.thread_root_id ??
      (parentRow ? ((await threadRootOf(tx, parentRow.id)) ?? parentRow.id) : null);
    const placed = new Set([trigger.id, ...(parentRow ? [parentRow.id] : [])]);
    if (rootId) {
      const base = () =>
        tx
          .selectFrom('message')
          .select(messageCols)
          .where('room_id', '=', room.id)
          .where('publication_id', 'is', null)
          .where('seq', '<', trigger.seq)
          .where('id', 'not in', [...placed]);
      const replies = await base()
        .where('thread_root_id', '=', rootId)
        .orderBy('seq', 'desc')
        .limit(THREAD_LIMIT)
        .execute();
      const root = placed.has(rootId)
        ? undefined
        : await base().where('id', '=', rootId).executeTakeFirst();
      threadRows = [...(root ? [root] : []), ...replies.reverse()];
    }
    for (const r of threadRows) placed.add(r.id);
    recent = await tx
      .selectFrom('message')
      .select(messageCols)
      .where('room_id', '=', room.id)
      .where('publication_id', 'is', null)
      .where('seq', '<', trigger.seq)
      .where('id', 'not in', [...placed])
      .orderBy('seq', 'desc')
      .limit(HISTORY_LIMIT)
      .execute();
    afterRows = await tx
      .selectFrom('message')
      .select(messageCols)
      .where('room_id', '=', room.id)
      .where('publication_id', 'is', null)
      .where('seq', '>', trigger.seq)
      .where('id', 'not in', [...placed])
      .orderBy('seq', 'desc')
      .limit(AFTER_LIMIT)
      .execute();
    afterRows.reverse();
  } else {
    recent = await tx
      .selectFrom('message')
      .select(messageCols)
      .where('room_id', '=', room.id)
      // A release message is compiled through section 5 while its publication is `released`.
      .where('publication_id', 'is', null)
      .orderBy('seq', 'desc')
      .limit(HISTORY_LIMIT)
      .execute();
  }
  // A message with its own reply request for this agent is answered in a separate run.
  const candidateIds = [...recent, ...afterRows, ...threadRows].map((m) => m.id);
  const separate = new Set(
    candidateIds.length === 0
      ? []
      : (
          await tx
            .selectFrom('reply_request')
            .select('message_id')
            .where('room_id', '=', room.id)
            .where('agent_principal_id', '=', run.agent_principal_id)
            // A failed, declined or cancelled request is not answered anywhere; a retry is a new row.
            .where('state', 'in', ['queued', 'running', 'answered'])
            .where('message_id', 'in', candidateIds)
            .execute()
        ).map((r) => r.message_id),
  );
  const mark = (list: HistoryMessage[]): HistoryMessage[] =>
    list.map((m) => (separate.has(m.id) ? { ...m, answeredSeparately: true } : m));
  let history = mark(await toHistory(recent.reverse(), readers));
  const historyAfter = mark(await toHistory(afterRows, readers));
  const thread = mark(await toHistory(threadRows, readers));
  const triggerParent = parentRow ? ((await toHistory([parentRow], readers))[0] ?? null) : null;

  // INV-06: a Home message may be about a room its owner can read; nothing else outside the Home.
  if (room.kind === 'home' && trigger?.about_room_id) {
    const aboutReaders = (await roomReaders(tx, [trigger.about_room_id])).get(
      trigger.about_room_id,
    );
    if (aboutReaders?.has(run.acting_for_principal_id)) {
      const about = await tx
        .selectFrom('message')
        .select(['id', 'author_principal_id', 'body'])
        .where('room_id', '=', trigger.about_room_id)
        .where('publication_id', 'is', null)
        .orderBy('seq', 'desc')
        .limit(ABOUT_ROOM_HISTORY_LIMIT)
        .execute();
      // The owner reads this room, and the run's output goes to the owner alone: the Home audience may read it.
      history = [...(await toHistory(about.reverse(), audience)), ...history];
    }
  }

  const heads = await tx
    .selectFrom('decision_revision as r')
    .innerJoin('decision as d', 'd.id', 'r.decision_id')
    .innerJoin('room as dr', 'dr.id', 'd.room_id')
    .select(['r.id', 'r.rev_no', 'r.value', 'r.rationale', 'd.key', 'd.room_id', 'd.release_scope'])
    .where('r.status', '=', 'approved')
    .where('d.workspace_id', '=', run.workspace_id)
    .where((eb) =>
      eb.or([
        eb('d.room_id', '=', room.id),
        ...(room.house_id
          ? [eb.and([eb('d.release_scope', '=', 'house'), eb('dr.house_id', '=', room.house_id)])]
          : []),
      ]),
    )
    .orderBy('r.created_at')
    .execute();
  const decisionRooms = [...new Set(heads.map((h) => h.room_id))];
  const roomRead = await roomReaders(tx, decisionRooms);
  const holders = room.house_id ? await houseGrantHolders(tx, room.house_id) : new Set<string>();
  const decisionReaders = new Map(
    heads.map((h) => [
      h.id,
      h.release_scope === 'house'
        ? new Set([...(roomRead.get(h.room_id) ?? []), ...holders])
        : (roomRead.get(h.room_id) ?? new Set<string>()),
    ]),
  );
  const decisions: DecisionHead[] = heads
    .sort((a, b) => Number(b.room_id === room.id) - Number(a.room_id === room.id))
    .map((h) => ({
      revisionId: h.id,
      revNo: h.rev_no,
      key: h.key,
      value: h.value,
      rationale: h.rationale,
      // Real readers (I-1): a house-scope decision is readable by its room's readers and House grant holders.
      readers: decisionReaders.get(h.id) ?? new Set<string>(),
    }));

  // Section 5: only `released` answers addressed to this room. Pending, source_updated, superseded,
  // rejected and withdrawn rows, and answers to other rooms, are never candidates (INV-05). A release
  // record covers the audience, so the I-1 reader set is not the gate.
  const released = await tx
    .selectFrom('publication as p')
    .innerJoin('room as sr', 'sr.id', 'p.source_room_id')
    .select(['p.id', 'p.body', 'sr.name'])
    .where('p.workspace_id', '=', run.workspace_id)
    .where('p.audience_room_id', '=', room.id)
    .where('p.state', '=', 'released')
    .orderBy('p.released_at', 'desc')
    .orderBy('p.id', 'desc')
    .execute();
  const publications: ReleasedPublication[] = released.map((p) => ({
    id: p.id,
    sourceRoomName: p.name,
    body: p.body,
    readers: new Set<string>(),
    releaseCoversAudience: true,
  }));

  // Section 4: the question this task waited on and the answer that woke it (wake event payload).
  let inputExchange: CompileSnapshot['inputExchange'];
  if (task) {
    const wake = await tx
      .selectFrom('event')
      .select('payload')
      .where('kind', '=', 'task.status_changed')
      .where('subject_id', '=', task.id)
      .where(sql<boolean>`payload @> ${JSON.stringify({ event: 'wake', reason: 'input' })}::jsonb`)
      .orderBy('seq', 'desc')
      .limit(1)
      .executeTakeFirst();
    const ids = wake?.payload as { waitingMessageId?: string; replyMessageId?: string } | undefined;
    if (ids?.waitingMessageId && ids.replyMessageId) {
      const rows = await tx
        .selectFrom('message')
        .select(['id', 'author_principal_id', 'body'])
        .where('id', 'in', [ids.waitingMessageId, ids.replyMessageId])
        .where('room_id', '=', task.room_id)
        .execute();
      const taskRoomReaders =
        (await roomReaders(tx, [task.room_id])).get(task.room_id) ?? new Set<string>();
      const load = async (id: string) =>
        (
          await toHistory(
            rows.filter((m) => m.id === id),
            taskRoomReaders,
          )
        )[0];
      const question = await load(ids.waitingMessageId);
      const answer = await load(ids.replyMessageId);
      if (question && answer) inputExchange = { question, answer };
    }
  }

  // Section 4: the attempt's checkpoint (a restart's copy carries the direction in notes) and the
  // previous attempt's end, with its stop evidence. Readable by the task room's readers (I-1).
  let checkpoint: CompileSnapshot['checkpoint'];
  if (task && attemptNo != null) {
    const rows = await tx
      .selectFrom('attempt')
      .select(['attempt_no', 'checkpoint', 'outcome', 'stop_evidence'])
      .where('task_id', '=', task.id)
      .where('attempt_no', 'in', [attemptNo, attemptNo - 1])
      .execute();
    const mine = rows.find((a) => a.attempt_no === attemptNo);
    const prev = rows.find((a) => a.attempt_no === attemptNo - 1);
    const cp = (mine?.checkpoint ?? {}) as Record<string, unknown>;
    const list = (v: unknown): string[] =>
      Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    const lines: string[] = [];
    if (prev) {
      lines.push(
        `Attempt ${prev.attempt_no} ended ${prev.outcome ?? 'unknown'}${prev.stop_evidence ? ` (evidence: ${prev.stop_evidence})` : ''}`,
      );
    }
    if (list(cp.completed_steps).length) lines.push(`Done: ${list(cp.completed_steps).join('; ')}`);
    if (typeof cp.next_step === 'string' && cp.next_step) lines.push(`Next: ${cp.next_step}`);
    if (list(cp.open_questions).length) lines.push(`Open: ${list(cp.open_questions).join('; ')}`);
    if (list(cp.evidence_refs).length) lines.push(`Evidence: ${list(cp.evidence_refs).join('; ')}`);
    // `direction` is only what a person gave this attempt's restart; agent-written notes are labelled as such.
    if (typeof cp.direction === 'string' && cp.direction) lines.push(`Direction: ${cp.direction}`);
    if (typeof cp.notes === 'string' && cp.notes && cp.notes !== cp.direction) {
      lines.push(`Notes: ${cp.notes}`);
    }
    if (lines.length) {
      checkpoint = {
        attemptNo: attemptNo,
        lines,
        readers: (await roomReaders(tx, [task.room_id])).get(task.room_id) ?? new Set<string>(),
      };
    }
  }

  // Section 4 (attempt runs) and the room's tasks (reply runs). The audience room alone is queried, so a
  // Home run never sees another room's tasks (INV-06); each task passes I-1 on its output room's readers.
  const related =
    task && attemptNo != null ? await loadRelatedTasks(tx, run.workspace_id, task) : undefined;
  const roomTasks = task ? undefined : await loadRoomTasks(tx, run.workspace_id, room.id);
  // Drafts of the audience room alone (a Home run gets only its own Home's); their readers are the
  // room's readers, exactly who may open the draft over HTTP (`room.read`).
  const roomDrafts = task
    ? undefined
    : await loadRoomDrafts(tx, run.workspace_id, room.id, readers);

  const isMaster = room.master_agent_id === run.agent_principal_id;
  const toolGrant = task
    ? attemptRunGrant(definition.tool_grant, task.tool_grant, isMaster)
    : replyRunGrant({
        definitionGrant: definition.tool_grant,
        readOnly: run.read_only,
        home: room.kind === 'home',
        roomMaster: isMaster,
      });
  const triggerHistory = trigger ? ((await toHistory([trigger], readers))[0] ?? null) : null;
  if (trigger && !triggerHistory) throw new KoinosError('internal', 'Trigger message is missing');
  // The task text is readable by the readers of the task's room (I-1 is checked per source).
  const taskReaders = task
    ? ((await roomReaders(tx, [task.room_id])).get(task.room_id) ?? new Set<string>())
    : null;
  return {
    snapshot: {
      audiencePrincipalIds,
      tokenBudget,
      definition: {
        id: definition.id,
        version: definition.version,
        systemPrompt: definition.system_prompt,
        direction: definition.direction,
        dutyHeading,
      },
      actingFor: { id: actingFor.id, displayName: actingFor.display_name },
      readOnly: run.read_only,
      toolGrant,
      trigger: triggerHistory,
      ...(task && taskReaders
        ? {
            task: {
              id: task.id,
              kind: task.kind,
              title: task.title,
              brief: task.brief,
              expectedResult: task.expected_result,
              completionRequires: task.completion_requires,
              readers: taskReaders,
            },
          }
        : {}),
      ...(checkpoint ? { checkpoint } : {}),
      ...(related ? { related } : {}),
      ...(roomTasks ? { roomTasks } : {}),
      ...(roomDrafts ? { roomDrafts } : {}),
      ...(inputExchange ? { inputExchange } : {}),
      decisions,
      publications,
      ...(trigger ? { triggerParent, thread, historyAfter } : {}),
      history,
    },
    toolGrant,
    controlGeneration: task
      ? task.control_generation
      : run.read_only
        ? null
        : room.control_generation,
  };
}
