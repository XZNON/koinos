import {
  HANDOFF_OFFER_HOURS,
  LEASE_DEFAULT_MINUTES,
  type HandoffDto,
  type OfferHandoffBody,
} from '@koinos/contracts';
import { enqueue, type Db, type Tx } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { authorizeRoom } from '../authz/load.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { writeNotification } from '../notifications/write.js';
import { toHandoffDto } from './dto.js';
import { mayReceive } from './rules.js';
import { byActor, hasDirectAccess, notFound } from './shared.js';
import { lockTarget, type LockedTarget } from './target.js';

export const OFFER_HANDOFF_ROUTE_ID = 'POST /handoffs';

const forbidden = (message: string): KoinosError => new KoinosError('forbidden', message);

/** 404 unless the actor can read the target; 403 unless the actor is its current owner (Q9). */
async function authorizeOffer(db: Db | Tx, actor: Actor, body: OfferHandoffBody): Promise<void> {
  let roomId = body.roomId;
  let owner: string | null = null;
  if (body.taskId) {
    const task = await db
      .selectFrom('task')
      .select(['room_id', 'owner_principal_id'])
      .where('id', '=', body.taskId)
      .where('workspace_id', '=', actor.workspaceId)
      .executeTakeFirst();
    if (!task) throw notFound();
    roomId = task.room_id;
    owner = task.owner_principal_id;
  }
  if (!roomId) throw notFound();
  await authorizeRoom(db, actor, roomId, 'room.read');
  if (!body.taskId) {
    const room = await db
      .selectFrom('room')
      .select(['kind', 'lead_principal_id'])
      .where('id', '=', roomId)
      .executeTakeFirst();
    owner = room && room.kind !== 'home' ? room.lead_principal_id : null;
  }
  if (owner === null || owner !== actor.principalId) {
    throw forbidden('Only the room lead or the task owner can offer control');
  }
}

async function assertEligible(
  tx: Tx,
  actor: Actor,
  target: LockedTarget,
  toPrincipalId: string,
): Promise<void> {
  const principal = await tx
    .selectFrom('principal')
    .select(['kind', 'status'])
    .where('id', '=', toPrincipalId)
    .where('workspace_id', '=', actor.workspaceId)
    .executeTakeFirst();
  if (!principal) throw notFound();
  if (
    toPrincipalId === actor.principalId ||
    !mayReceive(principal) ||
    !(await hasDirectAccess(tx, actor.workspaceId, toPrincipalId, target.roomId))
  ) {
    throw new KoinosError('validation_failed', 'This person cannot receive it');
  }
}

/**
 * `POST /handoffs` (V1-31, V1-32): offers a control lease or a full transfer. Checks in order:
 * target readable (404), actor is the owner (403), receipt, generation (409), recipient (400), one
 * open handoff per target (409). The `handoff.offered` event, the recipient's P1 and the
 * `handoff.expiry` job commit with the offer (INV-23). A lease's length is stored as
 * `lease_expires_at = created_at + length` (Q2).
 */
export function offerHandoffCommand(
  db: Db,
  actor: Actor,
  body: OfferHandoffBody,
): Promise<CommandOutcome<HandoffDto>> {
  return runCommand<HandoffDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: OFFER_HANDOFF_ROUTE_ID,
      authorize: (d) => authorizeOffer(d, actor, body),
      body,
    },
    async (tx) => {
      const target = await lockTarget(tx, actor.workspaceId, {
        ...(body.roomId ? { roomId: body.roomId } : {}),
        ...(body.taskId ? { taskId: body.taskId } : {}),
      });
      await authorizeOffer(tx, actor, body);
      const current = body.kind === 'lease' ? target.controlGeneration : target.ownershipGeneration;
      if (body.expectedGeneration !== current) {
        throw new KoinosError('stale_generation', 'Control changed; reload and retry', {
          generation: current,
        });
      }
      await assertEligible(tx, actor, target, body.toPrincipalId);
      const open = await tx
        .selectFrom('handoff')
        .select('id')
        .where(target.kind === 'task' ? 'task_id' : 'room_id', '=', target.id)
        .where('state', 'in', ['offered', 'active', 'pending_checkpoint'])
        .executeTakeFirst();
      if (open) throw new KoinosError('conflict', 'This already has an open handoff');
      const createdAt = new Date();
      const offerExpiresAt = new Date(createdAt.getTime() + HANDOFF_OFFER_HOURS * 3_600_000);
      const leaseMinutes = body.leaseMinutes ?? LEASE_DEFAULT_MINUTES;
      const row = await tx
        .insertInto('handoff')
        .values({
          workspace_id: actor.workspaceId,
          kind: body.kind,
          room_id: target.kind === 'room' ? target.id : null,
          task_id: target.kind === 'task' ? target.id : null,
          from_principal_id: actor.principalId,
          to_principal_id: body.toPrincipalId,
          expected_generation: current,
          created_at: createdAt,
          offer_expires_at: offerExpiresAt,
          lease_expires_at:
            body.kind === 'lease' ? new Date(createdAt.getTime() + leaseMinutes * 60_000) : null,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      await appendEvent(tx, {
        workspaceId: actor.workspaceId,
        roomId: target.roomId,
        kind: 'handoff.offered',
        subjectKind: 'handoff',
        subjectId: row.id,
        ...byActor(actor),
        payload: { handoffId: row.id },
      });
      await writeNotification(tx, {
        workspaceId: actor.workspaceId,
        principalId: body.toPrincipalId,
        priority: 1,
        kind: 'handoff.offered',
        roomId: target.roomId,
        subjectKind: 'handoff',
        subjectId: row.id,
        dedupeKey: `handoff.offered:${row.id}`,
      });
      await enqueue(tx, {
        lane: 'worker',
        kind: 'handoff.expiry',
        workspaceId: actor.workspaceId,
        payload: { handoffId: row.id, which: 'offer' },
        dedupeKey: `handoff:${row.id}:offer`,
        runAt: offerExpiresAt,
      });
      return { status: 201, body: await toHandoffDto(tx, row) };
    },
  );
}
