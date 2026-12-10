import type {
  HoldDto,
  MarkReadyBody,
  PlaceHoldBody,
  ReasonBody,
  RoomRole,
} from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import { sql } from 'kysely';
import type { Actor } from '../../authz/actor.js';
import { hasRoomRole } from '../../authz/roles.js';
import { runCommand, type CommandOutcome } from '../../commands/receipts.js';
import { KoinosError } from '../../errors.js';
import { appendEvent } from '../../feed/append.js';
import { authorizeRoom } from '../../places/rooms.js';
import { loadActionRoom } from '../load.js';
import { holdDtos } from './dto.js';
import { insertEditorialHold } from './place.js';
import { clearVerdict, hasReason, type ClearMode } from './rules.js';

export const PLACE_HOLD_ROUTE_ID = 'POST /actions/:id/holds';
export const MARK_READY_ROUTE_ID = 'POST /holds/:id/mark-ready';
export const BACKUP_CLEAR_ROUTE_ID = 'POST /holds/:id/backup-clear';
export const OVERRIDE_STALE_ROUTE_ID = 'POST /holds/:id/override-stale';

const forbidden = (m: string): KoinosError => new KoinosError('forbidden', m);

/**
 * Locks, in the order every path uses (task → room → decision → action → approval, #36 Q7): the
 * action's room, the decisions its revision is based on (`FOR SHARE`, like a save) and then the
 * action itself. Returns the action row.
 */
async function lockForHold(tx: Tx, workspaceId: string, actionId: string) {
  const room = await tx
    .selectFrom('action')
    .select('room_id')
    .where('id', '=', actionId)
    .where('workspace_id', '=', workspaceId)
    .executeTakeFirst();
  if (!room) throw new KoinosError('not_found', 'Not found');
  await tx.selectFrom('room').select('id').where('id', '=', room.room_id).forUpdate().execute();
  await sql`SELECT d.id FROM decision d WHERE d.id IN (SELECT r.decision_id FROM decision_revision r WHERE r.id = ANY (SELECT unnest(based_on_decision_revision_ids) FROM artifact_revision WHERE id = (SELECT artifact_revision_id FROM action WHERE id = ${actionId}))) ORDER BY d.id FOR SHARE`.execute(
    tx,
  );
  return tx
    .selectFrom('action')
    .selectAll()
    .where('id', '=', actionId)
    .forUpdate()
    .executeTakeFirstOrThrow();
}

async function holdActionId(db: Db | Tx, actor: Actor, holdId: string): Promise<string> {
  const row = await db
    .selectFrom('hold')
    .select('action_id')
    .where('id', '=', holdId)
    .where('workspace_id', '=', actor.workspaceId)
    .executeTakeFirst();
  if (!row) throw new KoinosError('not_found', 'Not found');
  return row.action_id;
}

async function dtoOf(tx: Tx | Db, actor: Actor, holdId: string): Promise<HoldDto> {
  const h = await tx
    .selectFrom('hold')
    .selectAll()
    .where('id', '=', holdId)
    .executeTakeFirstOrThrow();
  const a = await tx
    .selectFrom('action')
    .select(['id', 'room_id', 'state'])
    .where('id', '=', h.action_id)
    .executeTakeFirstOrThrow();
  const [dto] = await holdDtos(
    tx,
    actor,
    [h],
    new Map([[a.id, { roomId: a.room_id, proposed: a.state === 'proposed' }]]),
  );
  if (!dto) throw new KoinosError('internal', 'Hold was not stored');
  return dto;
}

/** `POST /actions/:id/holds`: an editor pauses a proposed send (D14). Never sends. */
export function placeHoldCommand(
  db: Db,
  actor: Actor,
  actionId: string,
  body: PlaceHoldBody,
): Promise<CommandOutcome<HoldDto>> {
  return runCommand<HoldDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: PLACE_HOLD_ROUTE_ID,
      authorize: async (d) => {
        const roomId = await loadActionRoom(d, actor, actionId);
        await authorizeRoom(d, actor, roomId, 'room.read');
        if (!(await hasRoomRole(d, actor.workspaceId, roomId, actor.principalId, 'editor'))) {
          throw forbidden('Only an editor can place a hold');
        }
      },
      params: { id: actionId },
      body,
    },
    async (tx) => placeHoldTx(tx, actor, actionId, body),
  );
}

export async function placeHoldTx(
  tx: Tx,
  actor: Actor,
  actionId: string,
  body: Pick<PlaceHoldBody, 'reason'>,
): Promise<{ status: number; body: HoldDto }> {
  const action = await lockForHold(tx, actor.workspaceId, actionId);
  if (action.state !== 'proposed') {
    throw new KoinosError('conflict', 'Only a proposed send can be held');
  }
  if (!hasReason(body.reason)) throw new KoinosError('validation_failed', 'A reason is required');
  const id = await insertEditorialHold(tx, {
    workspaceId: actor.workspaceId,
    actionId,
    reason: body.reason.trim(),
    placedBy: actor.principalId,
    by: { actorPrincipalId: actor.principalId, realPrincipalId: actor.realPrincipalId },
  });
  if (!id) throw new KoinosError('conflict', 'You already hold this send');
  return { status: 201, body: await dtoOf(tx, actor, id) };
}

async function clearTx(
  tx: Tx,
  actor: Actor,
  holdId: string,
  mode: ClearMode,
  reason: string,
): Promise<{ status: number; body: HoldDto }> {
  const actionId = await holdActionId(tx, actor, holdId);
  const action = await lockForHold(tx, actor.workspaceId, actionId);
  const hold = await tx
    .selectFrom('hold')
    .selectAll()
    .where('id', '=', holdId)
    .forUpdate()
    .executeTakeFirstOrThrow();
  const member = await tx
    .selectFrom('room_member')
    .select('roles')
    .where('room_id', '=', action.room_id)
    .where('principal_id', '=', actor.principalId)
    .where('access', '=', 'direct')
    .executeTakeFirst();
  const verdict = clearVerdict({
    kind: hold.kind as 'editorial' | 'clearance' | 'stale',
    active: hold.state === 'active',
    actionProposed: action.state === 'proposed',
    mode,
    roles: (member?.roles ?? []) as RoomRole[],
    isPlacer: hold.placed_by === actor.principalId,
    reason,
  });
  if (verdict === 'forbidden') throw forbidden('You cannot clear this hold');
  if (verdict === 'reason_required') {
    throw new KoinosError('validation_failed', 'A reason is required');
  }
  if (verdict === 'conflict') throw new KoinosError('conflict', 'This hold cannot be cleared');
  await tx
    .updateTable('hold')
    .set({
      state: 'cleared',
      clear_mode: mode,
      cleared_by: actor.principalId,
      clear_reason: reason.trim() || null,
      cleared_at: sql`now()`,
    })
    .where('id', '=', holdId)
    .execute();
  await appendEvent(tx, {
    workspaceId: actor.workspaceId,
    roomId: action.room_id,
    kind: 'hold.cleared',
    subjectKind: 'hold',
    subjectId: holdId,
    actorPrincipalId: actor.principalId,
    realPrincipalId: actor.realPrincipalId,
    payload: { actionId, mode },
  });
  return { status: 200, body: await dtoOf(tx, actor, holdId) };
}

/**
 * Order 404 → 403 → receipt → 409. The role is checked before the receipt; the hold's kind and
 * state, and a claimed action, are checked inside (409). Clearing never sends and takes no
 * `controlGeneration` (06 Conventions).
 */
function clearCommand(
  routeId: string,
  mode: ClearMode,
  role: RoomRole,
  placerOnly: boolean,
): (
  db: Db,
  actor: Actor,
  holdId: string,
  body: MarkReadyBody | ReasonBody,
) => Promise<CommandOutcome<HoldDto>> {
  return (db, actor, holdId, body) =>
    runCommand<HoldDto>(
      db,
      {
        principalId: actor.principalId,
        commandKey: body.commandKey,
        routeId,
        authorize: async (d) => {
          const actionId = await holdActionId(d, actor, holdId);
          const roomId = await loadActionRoom(d, actor, actionId);
          await authorizeRoom(d, actor, roomId, 'room.read');
          if (!(await hasRoomRole(d, actor.workspaceId, roomId, actor.principalId, role))) {
            throw forbidden('You cannot clear this hold');
          }
          if (placerOnly) {
            const h = await d
              .selectFrom('hold')
              .select('placed_by')
              .where('id', '=', holdId)
              .executeTakeFirstOrThrow();
            if (h.placed_by !== actor.principalId)
              throw forbidden('Only the placer can mark ready');
          }
          if (mode !== 'mark_ready' && !hasReason('reason' in body ? body.reason : '')) {
            throw new KoinosError('validation_failed', 'A reason is required');
          }
        },
        params: { id: holdId },
        body,
      },
      (tx) => clearTx(tx, actor, holdId, mode, 'reason' in body ? body.reason : ''),
    );
}

export const markReadyCommand = clearCommand(MARK_READY_ROUTE_ID, 'mark_ready', 'editor', true);
export const backupClearCommand = clearCommand(
  BACKUP_CLEAR_ROUTE_ID,
  'backup_clear',
  'backup_reviewer',
  false,
);
export const overrideStaleCommand = clearCommand(
  OVERRIDE_STALE_ROUTE_ID,
  'stale_override',
  'override_stale',
  false,
);

export const markReadyTx = (tx: Tx, actor: Actor, holdId: string) =>
  clearTx(tx, actor, holdId, 'mark_ready', '');
export const backupClearTx = (tx: Tx, actor: Actor, holdId: string, reason: string) =>
  clearTx(tx, actor, holdId, 'backup_clear', reason);
export const overrideStaleTx = (tx: Tx, actor: Actor, holdId: string, reason: string) =>
  clearTx(tx, actor, holdId, 'stale_override', reason);
