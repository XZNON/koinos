import type { AcceptHandoffBody, HandoffDto } from '@koinos/contracts';
import { enqueue, type Db, type Tx } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { acceptTransfer } from './transfer.js';
import { toHandoffDto, type HandoffRow } from './dto.js';
import { leaseExpiryOnAccept, nextState } from './rules.js';
import { byActor, closeHandoff, hasDirectAccess, loadPartyHandoff, lockHandoff } from './shared.js';
import { setController, type LockedTarget } from './target.js';

export const ACCEPT_HANDOFF_ROUTE_ID = 'POST /handoffs/:id/accept';

/** 403 unless the actor is the recipient and still has `direct` access to the target's room. */
async function assertRecipient(
  db: Db | Tx,
  actor: Actor,
  row: HandoffRow,
  roomId: string | null,
): Promise<void> {
  if (row.to_principal_id !== actor.principalId) {
    throw new KoinosError('forbidden', 'Only the recipient can accept');
  }
  if (!roomId || !(await hasDirectAccess(db, actor.workspaceId, actor.principalId, roomId))) {
    throw new KoinosError('forbidden', 'You no longer have access to this');
  }
}

async function roomOf(db: Db | Tx, row: HandoffRow): Promise<string | null> {
  if (row.room_id) return row.room_id;
  const task = await db
    .selectFrom('task')
    .select('room_id')
    .where('id', '=', row.task_id ?? '')
    .executeTakeFirst();
  return task?.room_id ?? null;
}

function assertGeneration(h: HandoffRow, target: LockedTarget, expected: number): void {
  if (expected !== h.expected_generation || expected !== target.controlGeneration) {
    throw new KoinosError('stale_generation', 'Control changed; reload and retry', {
      generation: target.controlGeneration,
    });
  }
}

/**
 * `POST /handoffs/:id/accept` for a lease (05): the recipient, access still valid (403), then the
 * receipt, then state and generation (409). `expectedGeneration` must equal both the offer's stored
 * generation and the current `control_generation`. The recipient becomes the controller, the
 * generation moves up by one, the lease clock restarts at the accept time (Q2) and a `handoff.expiry`
 * job is enqueued at its end. Approvals and holds are never touched (INV-15).
 */
export function acceptHandoffCommand(
  db: Db,
  actor: Actor,
  handoffId: string,
  body: AcceptHandoffBody,
): Promise<CommandOutcome<HandoffDto>> {
  return runCommand<HandoffDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: ACCEPT_HANDOFF_ROUTE_ID,
      authorize: async (d) => {
        const row = await loadPartyHandoff(d, actor, handoffId);
        await assertRecipient(d, actor, row, await roomOf(d, row));
      },
      params: { id: handoffId },
      body,
    },
    async (tx) => {
      const seen = await loadPartyHandoff(tx, actor, handoffId);
      const { handoff, target } = await lockHandoff(tx, seen, {
        lockRoomTasks: seen.kind === 'transfer',
      });
      await assertRecipient(tx, actor, handoff, target.roomId);
      if (handoff.kind === 'transfer') return acceptTransfer(tx, actor, handoff, target, body);
      const now = new Date();
      const to = nextState('accept', handoff.kind as 'lease' | 'transfer', handoff.state as never);
      if (!to || now >= handoff.offer_expires_at || !handoff.lease_expires_at) {
        throw new KoinosError('conflict', 'This offer can no longer be accepted');
      }
      assertGeneration(handoff, target, body.expectedGeneration);
      const leaseExpiresAt = leaseExpiryOnAccept(handoff.created_at, handoff.lease_expires_at, now);
      const row = await closeHandoff(tx, handoff, target, to, byActor(actor), {
        leaseExpiresAt,
        // One clock reading: `decided_at` is the instant the lease length restarts from (Q2).
        at: now,
      });
      await setController(tx, target, actor.principalId);
      await enqueue(tx, {
        lane: 'worker',
        kind: 'handoff.expiry',
        workspaceId: handoff.workspace_id,
        payload: { handoffId: handoff.id, which: 'lease' },
        dedupeKey: `handoff:${handoff.id}:lease`,
        runAt: leaseExpiresAt,
      });
      return { status: 200, body: await toHandoffDto(tx, row) };
    },
  );
}
