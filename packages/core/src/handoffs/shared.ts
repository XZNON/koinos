import type { HandoffState } from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { decideRoomAccess } from '../authz/access.js';
import { loadRoomFacts } from '../authz/load.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import type { HandoffRow } from './dto.js';
import { getSystemPrincipalId } from '../places/workspaces.js';
import { resumeFrozenWork } from './resume.js';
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
  options: { lockRoomTasks?: boolean } = {},
): Promise<{ handoff: HandoffRow; target: LockedTarget }> {
  // A room transfer that may settle here resumes its tasks' work; their rows come before the room (Q7).
  if (options.lockRoomTasks && h.room_id) {
    await tx
      .selectFrom('task')
      .select('id')
      .where('room_id', '=', h.room_id)
      .where('status', 'not in', ['done', 'cancelled', 'failed'])
      .orderBy('id')
      .forUpdate()
      .execute();
  }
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
  set: { leaseExpiresAt?: Date; exceptTaskId?: string; at?: Date } = {},
): Promise<HandoffRow> {
  const now = set.at ?? new Date();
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
    payload: {
      handoffId: h.id,
      from: h.state,
      to,
      // Ids only: the feed line resolves names the viewer may read (10 §4.5).
      targetKind: target.kind,
      kind: h.kind,
      toPrincipalId: h.to_principal_id,
    },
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
  // Leaving `pending_checkpoint` (settled, declined, cancelled, expired) lifts the freeze: start what it held.
  if (h.state === 'pending_checkpoint') await resumeFrozenWork(tx, row, by, set.exceptTaskId);
  return row;
}

/** The system principal as the actor of a transition no person made (a hook, a timer); else the grantor. */
export async function systemBy(tx: Tx, h: HandoffRow): Promise<By> {
  const system = await getSystemPrincipalId(tx, h.workspace_id).catch(() => h.from_principal_id);
  return { actorPrincipalId: system, realPrincipalId: system };
}
