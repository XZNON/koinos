import type { AskInput, AskOutput } from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { runCommand } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { authorizeRoom } from '../places/rooms.js';
import type { RunAuth } from '../runs/token.js';
import { controllerOf } from '../sends/guards.js';
import { lockLiveRun } from '../tasks/delegate.js';
import { escalateLimit } from '../tasks/escalate.js';
import { latestDefinition, loadPrincipal, offerTo } from '../tasks/lifecycle.js';
import { isSuitable } from '../tasks/rules.js';

/** Q-06 / INV-08: asks one task or reply request may make. */
export const MAX_ASKS = 3;

const notFound = (): KoinosError => new KoinosError('not_found', 'Not found');

/** Whether `principalId` may ask `roomId` (`room.ask`); any refusal reads as `not_found` (INV-04). */
async function mayAsk(
  db: Db | Tx,
  workspaceId: string,
  principalId: string,
  kind: Actor['kind'],
  roomId: string,
): Promise<boolean> {
  const actor: Actor = {
    principalId,
    realPrincipalId: principalId,
    workspaceId,
    kind,
    isAdmin: false,
  };
  return authorizeRoom(db, actor, roomId, 'room.ask').then(
    () => true,
    () => false,
  );
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505';
}

/**
 * `ask` for a run token (07, Q-06, INV-08). The question becomes a task of kind `ask` in the
 * answering room: owner = that room's effective controller, depth 0, no parent, grant `['get']` (so
 * the run has `{get, report, checkpoint}`), linked to its asker by `asked_from_*` (never
 * `parent_task_id`). Both the agent and the person it acts for need `room.ask` there, else
 * `not_found`. The fourth ask of a task or request, or a second to the same agent pair while one is
 * open, is `limit_exceeded` with a P1 to the accountable person, written in its own transaction
 * before the refusal. Nothing is written to the asking room (INV-05). Idempotent on the JSON-RPC ID.
 */
export async function bridgeAsk(
  db: Db,
  auth: RunAuth,
  input: AskInput,
  callId: string | number,
): Promise<AskOutput> {
  const commandKey = `run:${auth.runId}:${String(callId)}`;
  const result = await runCommand<AskOutput>(
    db,
    {
      principalId: auth.agentPrincipalId,
      commandKey,
      routeId: 'mcp ask',
      authorize: async () => {},
      body: input,
    },
    async (tx) => {
      const run = await lockLiveRun(tx, auth.runId);
      const audience = await tx
        .selectFrom('room')
        .select(['kind'])
        .where('id', '=', auth.audienceRoomId)
        .executeTakeFirst();
      if (run.read_only || !audience || audience.kind === 'home') {
        throw new KoinosError('forbidden', 'This run cannot ask another room');
      }
      // Lock order: run -> asking task or reply request -> target room (appendEvent).
      let asker: { kind: 'task' | 'request'; id: string; askCount: number; ownerId: string };
      if (run.task_id) {
        const task = await tx
          .selectFrom('task')
          .selectAll()
          .where('id', '=', run.task_id)
          .where('workspace_id', '=', auth.workspaceId)
          .forUpdate()
          .executeTakeFirstOrThrow();
        if (task.current_attempt_no !== run.attempt_no || task.status !== 'active') {
          throw new KoinosError('fenced', 'This attempt is no longer the current one');
        }
        if (run.control_generation !== task.control_generation) {
          throw new KoinosError('stale_generation', 'The control changed hands during this run');
        }
        asker = {
          kind: 'task',
          id: task.id,
          askCount: task.ask_count,
          ownerId: task.owner_principal_id,
        };
      } else if (run.reply_request_id) {
        const request = await tx
          .selectFrom('reply_request')
          .select(['id', 'ask_count', 'requested_by'])
          .where('id', '=', run.reply_request_id)
          .forUpdate()
          .executeTakeFirstOrThrow();
        asker = {
          kind: 'request',
          id: request.id,
          askCount: request.ask_count,
          ownerId: request.requested_by,
        };
      } else {
        throw new KoinosError('forbidden', 'This run cannot ask another room');
      }
      return askTarget(db, tx, {
        workspaceId: auth.workspaceId,
        audienceRoomId: auth.audienceRoomId,
        agentPrincipalId: auth.agentPrincipalId,
        actingForPrincipalId: auth.actingForPrincipalId,
        checkAgent: true,
        commandKey,
        asker,
        input,
      });
    },
  );
  return result.body;
}

export interface AskContext {
  workspaceId: string;
  audienceRoomId: string;
  agentPrincipalId: string;
  actingForPrincipalId: string;
  /** A run's agent needs `room.ask` too; a PAT agent is only the label (authority is the person's). */
  checkAgent: boolean;
  commandKey: string;
  asker: { kind: 'task' | 'request'; id: string; askCount: number; ownerId: string };
  input: AskInput;
}

/** The checks and writes of `ask` once the asker is locked; shared by the run and PAT forms. */
export async function askTarget(
  db: Db,
  tx: Tx,
  c: AskContext,
): Promise<{ status: number; body: AskOutput }> {
  const target = await tx
    .selectFrom('room')
    .select(['id', 'kind', 'master_agent_id'])
    .where('id', '=', c.input.room_id)
    .where('workspace_id', '=', c.workspaceId)
    .executeTakeFirst();
  if (
    !target ||
    target.kind === 'home' ||
    target.id === c.audienceRoomId ||
    (c.checkAgent && !(await mayAsk(tx, c.workspaceId, c.agentPrincipalId, 'agent', target.id))) ||
    !(await mayAsk(tx, c.workspaceId, c.actingForPrincipalId, 'user', target.id))
  ) {
    throw notFound();
  }
  const agentId = c.input.agent_id ?? target.master_agent_id;
  if (!agentId) throw notFound();
  const agent = await loadPrincipal(tx, c.workspaceId, agentId);
  const definition = agent?.kind === 'agent' ? await latestDefinition(tx, agentId) : undefined;
  const member =
    agentId === target.master_agent_id ||
    (await tx
      .selectFrom('room_member')
      .select('principal_id')
      .where('room_id', '=', target.id)
      .where('principal_id', '=', agentId)
      .executeTakeFirst()) !== undefined;
  if (!definition || !member || !isSuitable(definition, { kind: 'ask', team: null })) {
    throw notFound();
  }
  const ownerId = await controllerOf(tx, target.id);
  if (!ownerId) throw notFound();

  const refuse = async (kind: 'ask_count' | 'ask_pair'): Promise<never> => {
    await escalateLimit(db, {
      workspaceId: c.workspaceId,
      roomId: c.audienceRoomId,
      ownerId: c.asker.ownerId,
      subjectKind: c.asker.kind === 'task' ? 'task' : 'reply_request',
      subjectId: c.asker.id,
      commandKey: c.commandKey,
      kind,
    });
    throw new KoinosError('limit_exceeded', `At most ${MAX_ASKS} asks, one open per agent`);
  };
  if (c.asker.askCount >= MAX_ASKS) return refuse('ask_count');
  const open = await tx
    .selectFrom('task')
    .select('id')
    .where('kind', '=', 'ask')
    .where('created_by', '=', c.agentPrincipalId)
    .where('assignee_principal_id', '=', agentId)
    .where('status', 'not in', ['done', 'cancelled', 'failed'])
    .executeTakeFirst();
  if (open) return refuse('ask_pair');

  await (
    c.asker.kind === 'task'
      ? tx
          .updateTable('task')
          .set({ ask_count: c.asker.askCount + 1 })
          .where('id', '=', c.asker.id)
      : tx
          .updateTable('reply_request')
          .set({ ask_count: c.asker.askCount + 1 })
          .where('id', '=', c.asker.id)
  ).execute();
  let row;
  try {
    row = await tx
      .insertInto('task')
      .values({
        workspace_id: c.workspaceId,
        room_id: target.id,
        requested_in_room_id: c.audienceRoomId,
        output_room_id: target.id,
        asked_from_task_id: c.asker.kind === 'task' ? c.asker.id : null,
        asked_from_reply_request_id: c.asker.kind === 'request' ? c.asker.id : null,
        depth: 0,
        kind: 'ask',
        title: c.input.question.slice(0, 80),
        brief: c.input.question,
        expected_result: 'An answer for release',
        completion_requires: ['work'],
        created_by: c.agentPrincipalId,
        owner_principal_id: ownerId,
        assignee_principal_id: agentId,
        status: 'offered',
        tool_grant: ['get'],
      })
      .returningAll()
      .executeTakeFirstOrThrow();
  } catch (err) {
    // A concurrent ask of the same pair holds the unique index entry.
    if (isUniqueViolation(err)) return refuse('ask_pair');
    throw err;
  }
  await appendEvent(tx, {
    workspaceId: c.workspaceId,
    roomId: target.id,
    kind: 'task.created',
    subjectKind: 'task',
    subjectId: row.id,
    actorPrincipalId: c.agentPrincipalId,
    realPrincipalId: c.agentPrincipalId,
    payload: { taskId: row.id, kind: 'ask', parentTaskId: null, depth: 0 },
  });
  const settled = await offerTo(tx, row, {
    principalId: c.agentPrincipalId,
    realPrincipalId: c.agentPrincipalId,
  });
  const final = await tx
    .selectFrom('task')
    .select('status')
    .where('id', '=', settled.id)
    .executeTakeFirstOrThrow();
  return {
    status: 200,
    body: { task_id: row.id, status: final.status as AskOutput['status'] },
  };
}
