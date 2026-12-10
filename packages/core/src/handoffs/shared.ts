import type { HandoffState } from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { decideRoomAccess } from '../authz/access.js';
import { loadRoomFacts } from '../authz/load.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import type { HandoffRow } from './dto.js';
import { lockTarget, type LockedTarget } from './target.js';

export const notFound = (): KoinosError => new KoinosError('not_found', 'Not found');

/** Who is recorded as the actor of an event: a person, or the system for a timer or a cascade. */
export interface By {
  actorPrincipalId: string;
  realPrincipalId: string;
}

export const byActor = (actor: Actor): By => ({
  actorPrincipalId: actor.principalId,
  realPrincipalId: actor.realPrincipalId,
});

/** A handoff is visible to its grantor and its recipient only (INV-02): anyone else gets 404. */
export async function loadPartyHandoff(
  db: Db | Tx,
  actor: Actor,
  handoffId: string,
): Promise<HandoffRow> {
  const row = await db
    .selectFrom('handoff')
    .selectAll()
    .where('id', '=', handoffId)
    .where('workspace_id', '=', actor.workspaceId)
    .executeTakeFirst();
  if (!row) throw notFound();
  if (row.from_principal_id !== actor.principalId && row.to_principal_id !== actor.principalId) {
    throw notFound();
  }
  return row;
}

/** Whether the principal still reaches the room with `direct` access (row, House grant or lead). */
export async function hasDirectAccess(
  db: Db | Tx,
  workspaceId: string,
  principalId: string,
  roomId: string,
): Promise<boolean> {
  const loaded = await loadRoomFacts(db, workspaceId, principalId, roomId);
  return loaded !== null && decideRoomAccess(loaded.facts).access === 'direct';
}

export function targetRef(h: HandoffRow): { roomId?: string; taskId?: string } {
  return h.task_id ? { taskId: h.task_id } : h.room_id ? { roomId: h.room_id } : {};
}

/**
 * Locks the handoff's target (task then room, Q7), then the handoff row. The order is the same on
 * every path, so accept, return, revoke, expiry and the access-loss hook cannot deadlock.
 */
export async function lockHandoff(
  tx: Tx,
  h: HandoffRow,
): Promise<{ handoff: HandoffRow; target: LockedTarget }> {
  const target = await lockTarget(tx, h.workspace_id, targetRef(h));
  const handoff = await tx
    .selectFrom('handoff')
    .selectAll()
    .where('id', '=', h.id)
    .forUpdate()
    .executeTakeFirst();
  if (!handoff) throw notFound();
  return { handoff, target };
}

/**
 * Moves a locked handoff to `to` in the caller's transaction: state and `decided_at`, the
 * `handoff.state_changed` event, and the recipient's offer P1 resolved when the offer ends.
 */
export async function closeHandoff(
  tx: Tx,
  h: HandoffRow,
  target: LockedTarget,
  to: HandoffState,
  by: By,
  set: { leaseExpiresAt?: Date } = {},
): Promise<HandoffRow> {
  const now = new Date();
  const row = await tx
    .updateTable('handoff')
    .set({
      state: to,
      decided_at: now,
      ...(set.leaseExpiresAt ? { lease_expires_at: set.leaseExpiresAt } : {}),
    })
    .where('id', '=', h.id)
    .where('state', '=', h.state)
    .returningAll()
    .executeTakeFirst();
  if (!row) throw new KoinosError('conflict', 'The handoff changed; reload and retry');
  await appendEvent(tx, {
    workspaceId: h.workspace_id,
    roomId: target.roomId,
    kind: 'handoff.state_changed',
    subjectKind: 'handoff',
    subjectId: h.id,
    ...by,
    payload: { handoffId: h.id, from: h.state, to },
  });
  if (h.state === 'offered') {
    await tx
      .updateTable('notification')
      .set({ state: 'resolved', resolved_at: now })
      .where('principal_id', '=', h.to_principal_id)
      .where('dedupe_key', '=', `handoff.offered:${h.id}`)
      .where('state', 'in', ['created', 'seen'])
      .execute();
  }
  return row;
}
