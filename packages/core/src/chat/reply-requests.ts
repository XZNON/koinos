import { ReplyRequestState, type ReplyRequestDto } from '@koinos/contracts';
import type { Db, DB, Tx } from '@koinos/db';
import { sql, type Selectable } from 'kysely';
import type { Actor } from '../authz/actor.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { principalRefs } from '../places/principals.js';
import { authorizeRoom } from '../places/rooms.js';
import { startNextForPair } from '../runs/create.js';
import { endRunInTx } from '../runs/end.js';
import type { AgentActivation } from './router.js';

export type ReplyRequestRow = Selectable<DB['reply_request']>;

export const CANCEL_ROUTE_ID = 'POST /reply-requests/:id/cancel';
export const RETRY_ROUTE_ID = 'POST /reply-requests/:id/retry';

export async function replyRequestDtos(
  db: Db,
  workspaceId: string,
  rows: readonly ReplyRequestRow[],
): Promise<ReplyRequestDto[]> {
  const refs = await principalRefs(
    db,
    workspaceId,
    rows.map((r) => r.agent_principal_id),
  );
  const extra = new Map<
    string,
    { position: number | null; paused: boolean; off: boolean; runId: string | null }
  >();
  for (const r of rows) {
    let position: number | null = null;
    if (r.state === 'queued') {
      const ahead = await db
        .selectFrom('reply_request')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('room_id', '=', r.room_id)
        .where('agent_principal_id', '=', r.agent_principal_id)
        .where('state', '=', 'queued')
        // Compared in SQL: a JS Date has lost the row's microseconds.
        .where(
          sql<boolean>`(created_at, id) <= (SELECT created_at, id FROM reply_request WHERE id = ${r.id})`,
        )
        .executeTakeFirstOrThrow();
      position = Number(ahead.n);
    }
    const paused =
      r.state === 'running' &&
      (await db
        .selectFrom('run')
        .select('id')
        .where('reply_request_id', '=', r.id)
        .where('state', '=', 'paused_provider')
        .executeTakeFirst()) !== undefined;
    const off =
      r.state === 'failed' &&
      (await db
        .selectFrom('run')
        .select('id')
        .where('reply_request_id', '=', r.id)
        .where('error', '=', 'kill_switch')
        .executeTakeFirst()) !== undefined;
    const live =
      r.state === 'running'
        ? await db
            .selectFrom('run')
            .select('id')
            .where('reply_request_id', '=', r.id)
            .where('state', 'in', ['starting', 'running', 'paused_provider'])
            .executeTakeFirst()
        : undefined;
    extra.set(r.id, { position, paused, off, runId: live?.id ?? null });
  }
  return rows.map((r) => {
    const agent = refs.get(r.agent_principal_id);
    if (!agent) throw new KoinosError('internal', 'Reply request agent is missing');
    const more = extra.get(r.id);
    return {
      queuePosition: more?.position ?? null,
      declineReason: r.state === 'declined' ? r.decline_reason : null,
      pausedProvider: more?.paused ?? false,
      modelAccessOff: more?.off ?? false,
      resumeAt: r.state === 'queued' && r.resume_at ? r.resume_at.toISOString() : null,
      runId: more?.runId ?? null,
      id: r.id,
      roomId: r.room_id,
      messageId: r.message_id,
      agent,
      requestedBy: r.requested_by,
      readOnly: r.read_only,
      askCount: r.ask_count,
      state: ReplyRequestState.parse(r.state),
      createdAt: r.created_at.toISOString(),
    };
  });
}

/** Writes the `reply_request.<state>` feed event carrying the DTO (orchestrator ruling 10). */
export async function emitReplyRequestEvent(
  tx: Tx,
  row: ReplyRequestRow,
  actorPrincipalId: string,
  realPrincipalId: string,
): Promise<void> {
  const [dto] = await replyRequestDtos(tx, row.workspace_id, [row]);
  await appendEvent(tx, {
    workspaceId: row.workspace_id,
    roomId: row.room_id,
    kind: `reply_request.${ReplyRequestState.parse(row.state)}`,
    subjectKind: 'reply_request',
    subjectId: row.id,
    actorPrincipalId,
    realPrincipalId,
    payload: { replyRequest: dto },
  });
}

/**
 * A request that leaves the queue moves the others up: their events are written again, in the
 * same transaction, so each chip carries its current `queuePosition`.
 */
export async function refreshQueuedPositions(
  tx: Tx,
  roomId: string,
  agentPrincipalId: string,
): Promise<void> {
  const queued = await tx
    .selectFrom('reply_request')
    .selectAll()
    .where('room_id', '=', roomId)
    .where('agent_principal_id', '=', agentPrincipalId)
    .where('state', '=', 'queued')
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  for (const row of queued) {
    await emitReplyRequestEvent(tx, row, row.agent_principal_id, row.agent_principal_id);
  }
}

/**
 * Inserts one `queued` reply request per activation, writes its event, and starts the run for each
 * pair that is idle (08 §1). Called by `postMessage` in the same transaction as the message.
 */
export async function createReplyRequests(
  tx: Tx,
  actor: Actor,
  input: {
    roomId: string;
    messageId: string;
    activations: readonly AgentActivation[];
    askCount?: number;
  },
): Promise<ReplyRequestDto[]> {
  const created: ReplyRequestRow[] = [];
  for (const a of input.activations) {
    const row = await tx
      .insertInto('reply_request')
      .values({
        workspace_id: actor.workspaceId,
        room_id: input.roomId,
        message_id: input.messageId,
        agent_principal_id: a.agentId,
        requested_by: actor.principalId,
        read_only: a.readOnly,
        ask_count: input.askCount ?? 0,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    created.push(row);
    await emitReplyRequestEvent(tx, row, actor.principalId, actor.realPrincipalId);
    await startNextForPair(tx, row.room_id, row.agent_principal_id);
  }
  return replyRequestDtos(tx, actor.workspaceId, created);
}

/**
 * R4 for an `ask` released or rejected to a reply-request asker (08 �1): a new `reply_request` for
 * the asking agent on the original message, `ask_count` and `read_only` copied, `requested_by` the
 * original requester (so the run acts for that person). The caller holds the original request.
 */
export async function createAskWakeRequest(
  tx: Tx,
  original: ReplyRequestRow,
  agentPrincipalId: string,
): Promise<ReplyRequestRow> {
  const row = await tx
    .insertInto('reply_request')
    .values({
      workspace_id: original.workspace_id,
      room_id: original.room_id,
      message_id: original.message_id,
      agent_principal_id: agentPrincipalId,
      requested_by: original.requested_by,
      read_only: original.read_only,
      ask_count: original.ask_count,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  await emitReplyRequestEvent(tx, row, agentPrincipalId, agentPrincipalId);
  await startNextForPair(tx, row.room_id, row.agent_principal_id);
  return row;
}

async function loadRequest(tx: Tx, actor: Actor, id: string): Promise<ReplyRequestRow> {
  const row = await tx
    .selectFrom('reply_request')
    .selectAll()
    .where('id', '=', id)
    .where('workspace_id', '=', actor.workspaceId)
    .forUpdate()
    .executeTakeFirst();
  if (!row) throw new KoinosError('not_found', 'Not found');
  return row;
}

/** Cancels the requester's own `queued` request; its run, if it already has one, ends `superseded`. */
export function cancelReplyRequestCommand(
  db: Db,
  actor: Actor,
  id: string,
  commandKey: string,
): Promise<CommandOutcome<ReplyRequestDto>> {
  return runCommand<ReplyRequestDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey,
      routeId: CANCEL_ROUTE_ID,
      authorize: async (d) => {
        const row = await d
          .selectFrom('reply_request')
          .select(['room_id'])
          .where('id', '=', id)
          .where('workspace_id', '=', actor.workspaceId)
          .executeTakeFirst();
        if (!row) throw new KoinosError('not_found', 'Not found');
        await authorizeRoom(d, actor, row.room_id, 'room.read');
      },
      params: { id },
    },
    async (tx) => {
      // Run before reply request (04 Lock order), the order claim takes them in.
      const queuedRun = await tx
        .selectFrom('run')
        .select('id')
        .where('reply_request_id', '=', id)
        .where('workspace_id', '=', actor.workspaceId)
        .where('state', '=', 'queued')
        .forUpdate()
        .executeTakeFirst();
      const row = await loadRequest(tx, actor, id);
      if (row.requested_by !== actor.principalId) {
        throw new KoinosError('forbidden', 'Only the requester can cancel this request');
      }
      if (row.state !== 'queued') {
        throw new KoinosError('conflict', 'Only a queued request can be cancelled');
      }
      const cancelled = await tx
        .updateTable('reply_request')
        .set({ state: 'cancelled' })
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      // The run ends in this transaction with its own run.failed event (INV-23).
      if (queuedRun)
        await endRunInTx(tx, { runId: queuedRun.id, outcome: 'failed', error: 'superseded' });
      await emitReplyRequestEvent(tx, cancelled, actor.principalId, actor.realPrincipalId);
      await refreshQueuedPositions(tx, row.room_id, row.agent_principal_id);
      await startNextForPair(tx, row.room_id, row.agent_principal_id);
      const [dto] = await replyRequestDtos(tx, actor.workspaceId, [cancelled]);
      if (!dto) throw new KoinosError('internal', 'Reply request was not stored');
      return { status: 200, body: dto };
    },
  );
}

/** Retries the requester's own `failed` request as a new request for the same message and agent. */
export function retryReplyRequestCommand(
  db: Db,
  actor: Actor,
  id: string,
  commandKey: string,
): Promise<CommandOutcome<ReplyRequestDto>> {
  return runCommand<ReplyRequestDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey,
      routeId: RETRY_ROUTE_ID,
      authorize: async (d) => {
        const row = await d
          .selectFrom('reply_request')
          .select(['room_id'])
          .where('id', '=', id)
          .where('workspace_id', '=', actor.workspaceId)
          .executeTakeFirst();
        if (!row) throw new KoinosError('not_found', 'Not found');
        await authorizeRoom(d, actor, row.room_id, 'room.post');
      },
      params: { id },
    },
    async (tx) => {
      const row = await loadRequest(tx, actor, id);
      if (row.requested_by !== actor.principalId) {
        throw new KoinosError('forbidden', 'Only the requester can retry this request');
      }
      if (row.state !== 'failed') {
        throw new KoinosError('conflict', 'Only a failed request can be retried');
      }
      const newer = await tx
        .selectFrom('reply_request')
        .select('id')
        .where('message_id', '=', row.message_id)
        .where('agent_principal_id', '=', row.agent_principal_id)
        .where('created_at', '>', (eb) =>
          eb.selectFrom('reply_request').select('created_at').where('id', '=', id),
        )
        .limit(1)
        .executeTakeFirst();
      if (newer) throw new KoinosError('conflict', 'This request was already retried');
      const [dto] = await createReplyRequests(tx, actor, {
        roomId: row.room_id,
        messageId: row.message_id,
        activations: [{ agentId: row.agent_principal_id, readOnly: row.read_only }],
        askCount: row.ask_count,
      });
      if (!dto) throw new KoinosError('internal', 'Reply request was not stored');
      return { status: 201, body: dto };
    },
  );
}
