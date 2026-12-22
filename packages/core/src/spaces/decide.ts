import type { SpaceProposalCommandBody, SpaceProposalDto } from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import { sql } from 'kysely';
import type { Actor } from '../authz/actor.js';
import { authorizeRoom } from '../authz/load.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { canCreate } from './authority.js';
import { createSpacesTx } from './create.js';
import { spaceProposalDtos } from './read.js';

export const APPROVE_SPACE_ROUTE_ID = 'POST /space-proposals/:id/approve';
export const DECLINE_SPACE_ROUTE_ID = 'POST /space-proposals/:id/decline';

type Kind = 'approve' | 'decline';

async function load(db: Db | Tx, actor: Actor, id: string, lock = false) {
  let q = db
    .selectFrom('space_proposal')
    .selectAll()
    .where('id', '=', id)
    .where('workspace_id', '=', actor.workspaceId);
  if (lock) q = q.forUpdate();
  const row = await q.executeTakeFirst();
  if (!row) throw new KoinosError('not_found', 'Not found');
  return row;
}

/**
 * 404 (cannot read the room), then 403 (no authority), before the receipt (06 pipeline). Approving
 * needs the authority to create those places by hand (DN-6); declining also lets the person the agent
 * acts for decline. The state guard runs inside the transaction, so a replay returns the stored result.
 */
async function authorizeDecide(db: Db, actor: Actor, id: string, kind: Kind): Promise<void> {
  const row = await load(db, actor, id);
  await authorizeRoom(db, actor, row.room_id, 'room.read');
  const authority = await canCreate(db, actor, { houseId: row.house_id });
  const own = kind === 'decline' && row.acting_for_principal_id === actor.principalId;
  if (!authority && !own) {
    throw new KoinosError('forbidden', 'You cannot create these places');
  }
}

async function resolveNotifications(tx: Tx, proposalId: string): Promise<void> {
  await tx
    .updateTable('notification')
    .set({ state: 'resolved', resolved_at: sql`now()` })
    .where('subject_kind', '=', 'space_proposal')
    .where('subject_id', '=', proposalId)
    .where('state', 'in', ['created', 'seen'])
    .execute();
}

async function decideTx(tx: Tx, actor: Actor, id: string, kind: Kind): Promise<SpaceProposalDto> {
  const row = await load(tx, actor, id, true);
  if (row.state !== 'proposed') {
    throw new KoinosError('conflict', 'This proposal was already decided', {
      current: { state: row.state },
    });
  }
  const approved = kind === 'approve';
  const created = approved ? await createSpacesTx(tx, actor, row) : null;
  const done = await tx
    .updateTable('space_proposal')
    .set({
      state: approved ? 'approved' : 'declined',
      decided_by: actor.principalId,
      decided_at: sql`now()`,
      ...(created
        ? {
            created_via: 'approval',
            created_house_id: created.houseId,
            created_room_ids: created.roomIds,
          }
        : {}),
    })
    .where('id', '=', id)
    .returningAll()
    .executeTakeFirstOrThrow();
  await appendEvent(tx, {
    workspaceId: actor.workspaceId,
    roomId: row.room_id,
    kind: approved ? 'space_proposal.approved' : 'space_proposal.declined',
    subjectKind: 'space_proposal',
    subjectId: id,
    actorPrincipalId: actor.principalId,
    realPrincipalId: actor.realPrincipalId,
    payload: created
      ? {
          proposalId: id,
          state: 'approved',
          via: 'approval',
          houseId: created.houseId,
          roomIds: created.roomIds,
        }
      : { proposalId: id, state: 'declined' },
  });
  await resolveNotifications(tx, id);
  const [dto] = await spaceProposalDtos(tx, actor, [done]);
  if (!dto) throw new KoinosError('internal', 'Proposal missing');
  return dto;
}

function command(routeId: string, kind: Kind) {
  return (
    db: Db,
    actor: Actor,
    id: string,
    body: SpaceProposalCommandBody,
  ): Promise<CommandOutcome<SpaceProposalDto>> =>
    runCommand<SpaceProposalDto>(
      db,
      {
        principalId: actor.principalId,
        commandKey: body.commandKey,
        routeId,
        authorize: (d) => authorizeDecide(d, actor, id, kind),
        params: { id },
        body,
      },
      async (tx) => ({ status: 200, body: await decideTx(tx, actor, id, kind) }),
    );
}

/** `POST /space-proposals/:id/approve`: creates the places with the approver as actor (D25). */
export const approveSpaceProposalCommand = command(APPROVE_SPACE_ROUTE_ID, 'approve');
/** `POST /space-proposals/:id/decline`. */
export const declineSpaceProposalCommand = command(DECLINE_SPACE_ROUTE_ID, 'decline');
