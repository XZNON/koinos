import type { Tx } from '@koinos/db';
import { emitReplyRequestEvent } from '../chat/reply-requests.js';
import { appendEvent } from '../feed/append.js';
import { endRunInTx } from '../runs/end.js';
import { lockRooms } from '../sends/locks.js';

/** Who an agent event is attributed to (the verified actor, INV-01). */
export interface AgentEventWho {
  workspaceId: string;
  principalId: string;
  realPrincipalId: string;
}

export type AgentEventKind =
  | 'agent.created'
  | 'agent.updated'
  | 'agent.rooms_changed'
  | 'agent.retired';

/** Writes one agent event into each room, locking the rooms in sorted ID order first (04 Lock order). */
export async function emitAgentEvent(
  tx: Tx,
  who: AgentEventWho,
  kind: AgentEventKind,
  principalId: string,
  roomIds: readonly string[],
  payload: Record<string, unknown> = {},
): Promise<void> {
  const ids = [...new Set(roomIds)].sort();
  await lockRooms(tx, ids);
  for (const roomId of ids) {
    await appendEvent(tx, {
      workspaceId: who.workspaceId,
      roomId,
      kind,
      subjectKind: 'agent',
      subjectId: principalId,
      actorPrincipalId: who.principalId,
      realPrincipalId: who.realPrincipalId,
      payload: { principalId, ...payload },
    });
  }
}

/**
 * Retires an agent in the caller's transaction (05 Agent definition `retire`): its queued runs end
 * `superseded`, its `queued` reply requests are cancelled, every `room_member` row is deleted, every
 * version is `retired` and `agent.retired` is written into each room it left. Live runs are not
 * stopped; they finish on their pinned version. The caller checks that retiring is allowed.
 * `skipLockedRuns` is for a path that already holds the task (04 Lock order): a run it cannot lock
 * is being claimed or ended and is handled by that path.
 */
export async function retireAgentInTx(
  tx: Tx,
  who: AgentEventWho,
  principalId: string,
  opts: { skipLockedRuns?: boolean; extraRoomIds?: readonly string[] } = {},
): Promise<string[]> {
  // Run before reply request (04 Lock order).
  const queued = await tx
    .selectFrom('reply_request')
    .select('id')
    .where('agent_principal_id', '=', principalId)
    .where('state', '=', 'queued')
    .execute();
  if (queued.length > 0) {
    let q = tx
      .selectFrom('run')
      .select('id')
      .where(
        'reply_request_id',
        'in',
        queued.map((r) => r.id),
      )
      .where('state', '=', 'queued')
      .orderBy('id')
      .forUpdate();
    if (opts.skipLockedRuns) q = q.skipLocked();
    for (const r of await q.execute()) {
      await endRunInTx(tx, { runId: r.id, outcome: 'failed', error: 'superseded' });
    }
  }
  const rows = await tx
    .selectFrom('room_member')
    .select('room_id')
    .where('principal_id', '=', principalId)
    .execute();
  const roomIds = [...new Set([...rows.map((r) => r.room_id), ...(opts.extraRoomIds ?? [])])];
  await lockRooms(tx, roomIds);
  const cancelled = queued.length
    ? await tx
        .updateTable('reply_request')
        .set({ state: 'cancelled' })
        .where(
          'id',
          'in',
          queued.map((r) => r.id),
        )
        .where('state', '=', 'queued')
        .returningAll()
        .execute()
    : [];
  for (const rr of cancelled) {
    await emitReplyRequestEvent(tx, rr, who.principalId, who.realPrincipalId);
  }
  await tx.deleteFrom('room_member').where('principal_id', '=', principalId).execute();
  await tx
    .updateTable('agent_definition')
    .set({ status: 'retired' })
    .where('principal_id', '=', principalId)
    .execute();
  await emitAgentEvent(tx, who, 'agent.retired', principalId, roomIds);
  return roomIds;
}
