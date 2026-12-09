import {
  HouseLevel,
  InvitationKind,
  InvitationState,
  type CreateInvitationBody,
  type CreateInvitationResponse,
  type InvitationDto,
} from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { authorizeHouse, authorizeRoom } from '../authz/load.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { hashLinkToken, newLinkToken } from './link-tokens.js';

export const CREATE_INVITATION_ROUTE_ID = 'POST /invitations';
export const REVOKE_INVITATION_ROUTE_ID = 'DELETE /invitations/:id';

/** A reset link lasts 1 hour (DN-7). */
export const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;
const MEMBER_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const notFound = (): KoinosError => new KoinosError('not_found', 'Not found');

type Row = {
  id: string;
  kind: string;
  state: string;
  email: string | null;
  house_id: string | null;
  house_level: string | null;
  room_ids: string[];
  target_principal_id: string | null;
  expires_at: Date;
  created_at: Date;
};

const COLUMNS = [
  'id',
  'kind',
  'state',
  'email',
  'house_id',
  'house_level',
  'room_ids',
  'target_principal_id',
  'expires_at',
  'created_at',
] as const;

function toDto(r: Row): InvitationDto {
  return {
    id: r.id,
    kind: InvitationKind.parse(r.kind),
    state: InvitationState.parse(r.state),
    email: r.email,
    houseId: r.house_id,
    houseLevel: r.house_level ? HouseLevel.parse(r.house_level) : null,
    roomIds: r.room_ids,
    targetPrincipalId: r.target_principal_id,
    expiresAt: r.expires_at.toISOString(),
    createdAt: r.created_at.toISOString(),
  };
}

/** The reset target's account email; `validation_failed` without a `user_account` (ruling 16). */
async function resetTarget(
  db: Db,
  workspaceId: string,
  principalId: string,
): Promise<{ email: string }> {
  const row = await db
    .selectFrom('principal as p')
    .leftJoin('user_account as a', 'a.id', 'p.user_account_id')
    .select(['p.kind', 'p.status', 'a.email'])
    .where('p.id', '=', principalId)
    .where('p.workspace_id', '=', workspaceId)
    .executeTakeFirst();
  if (!row) throw notFound();
  if (row.kind !== 'user' || row.status !== 'active' || !row.email) {
    throw new KoinosError('validation_failed', 'This principal has no password to reset');
  }
  return { email: row.email };
}

export interface CreatePasswordResetInput {
  workspaceId: string;
  /** A workspace admin or the workspace's `system` principal (CLI). */
  createdBy: string;
  targetPrincipalId: string;
}

/** Inserts a 1-hour `password_reset` invitation; returns the one-time token. Only its hash is stored. */
export async function insertPasswordReset(
  db: Db | Tx,
  input: CreatePasswordResetInput,
  email: string,
): Promise<{ id: string; token: string; expiresAt: Date }> {
  const token = newLinkToken();
  const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS);
  const row = await db
    .insertInto('invitation')
    .values({
      workspace_id: input.workspaceId,
      kind: 'password_reset',
      token_hash: hashLinkToken(token),
      created_by: input.createdBy,
      email,
      target_principal_id: input.targetPrincipalId,
      expires_at: expiresAt,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return { id: row.id, token, expiresAt };
}

/** CLI `reset-link`: the workspace principal whose account has `email`, or `not_found`. */
export async function createPasswordResetByEmail(
  db: Db,
  input: { workspaceId: string; createdBy: string; email: string },
): Promise<{ token: string }> {
  const target = await db
    .selectFrom('principal as p')
    .innerJoin('user_account as a', 'a.id', 'p.user_account_id')
    .select(['p.id', 'a.email'])
    .where('p.workspace_id', '=', input.workspaceId)
    .where('p.kind', '=', 'user')
    .where('p.status', '=', 'active')
    .where((eb) => eb(eb.fn('lower', ['a.email']), '=', input.email.trim().toLowerCase()))
    .executeTakeFirst();
  if (!target) throw notFound();
  const inv = await insertPasswordReset(
    db,
    { workspaceId: input.workspaceId, createdBy: input.createdBy, targetPrincipalId: target.id },
    target.email,
  );
  return { token: inv.token };
}

/** Authorization and shape checks of `POST /invitations`; visibility first, role second (06). */
async function authorizeCreate(db: Db, actor: Actor, body: CreateInvitationBody): Promise<void> {
  if (actor.kind !== 'user') throw new KoinosError('forbidden', 'Only a person can invite');
  if (body.kind === 'password_reset') {
    if (!actor.isAdmin) throw new KoinosError('forbidden', 'Only a workspace admin can do this');
    if (!body.targetPrincipalId || body.houseId || body.houseLevel || body.roomIds.length > 0) {
      throw new KoinosError('validation_failed', 'A reset names its target principal only');
    }
    await resetTarget(db, actor.workspaceId, body.targetPrincipalId);
    // Ruling 19: a reset changes the account's password everywhere, so a workspace admin may not
    // reset an account that is active in another workspace. The operator CLI may.
    const elsewhere = await db
      .selectFrom('principal as t')
      .innerJoin('principal as o', 'o.user_account_id', 't.user_account_id')
      .select('o.id')
      .where('t.id', '=', body.targetPrincipalId)
      .where('o.workspace_id', '<>', actor.workspaceId)
      .where('o.status', '=', 'active')
      .executeTakeFirst();
    if (elsewhere) {
      throw new KoinosError(
        'forbidden',
        'This account belongs to other workspaces too; ask the operator to reset it',
      );
    }
    return;
  }
  if (body.targetPrincipalId) {
    throw new KoinosError('validation_failed', 'A member invitation has no target principal');
  }
  if ((body.houseId === undefined) !== (body.houseLevel === undefined)) {
    throw new KoinosError('validation_failed', 'houseId and houseLevel go together');
  }
  if (body.roomIds.length > 0 && !body.houseId) {
    throw new KoinosError('validation_failed', 'Rooms need a House');
  }
  if (!body.houseId) {
    if (!actor.isAdmin) throw new KoinosError('forbidden', 'Only a workspace admin can invite');
    return;
  }
  await authorizeHouse(db, actor, body.houseId, 'house.grants.set');
  for (const roomId of body.roomIds) {
    await authorizeRoom(db, actor, roomId, 'room.members.set');
    const room = await db
      .selectFrom('room')
      .select('house_id')
      .where('id', '=', roomId)
      .where('workspace_id', '=', actor.workspaceId)
      .executeTakeFirst();
    if (room?.house_id !== body.houseId) {
      throw new KoinosError('validation_failed', 'A room must belong to the invitation House');
    }
  }
}

/**
 * `POST /invitations`: a workspace admin or House admin invites a member (7 days); a workspace
 * admin makes a reset link (1 h). `link` is in the 201 response only; the stored receipt holds
 * the metadata without it (DN-1).
 */
export function createInvitationCommand(
  db: Db,
  actor: Actor,
  body: CreateInvitationBody,
  publicUrl: string,
): Promise<CommandOutcome<CreateInvitationResponse>> {
  const base = publicUrl.replace(/\/+$/, '');
  return runCommand<CreateInvitationResponse>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: CREATE_INVITATION_ROUTE_ID,
      authorize: (d) => authorizeCreate(d, actor, body),
      body,
      stripForReceipt: ({ invitation }) => ({ invitation }),
    },
    async (tx) => {
      await authorizeCreate(tx, actor, body);
      let token: string;
      let id: string;
      if (body.kind === 'password_reset') {
        const target = await resetTarget(tx, actor.workspaceId, body.targetPrincipalId ?? '');
        const made = await insertPasswordReset(
          tx,
          {
            workspaceId: actor.workspaceId,
            createdBy: actor.principalId,
            targetPrincipalId: body.targetPrincipalId ?? '',
          },
          target.email,
        );
        token = made.token;
        id = made.id;
      } else {
        token = newLinkToken();
        const email = body.email?.trim();
        const row = await tx
          .insertInto('invitation')
          .values({
            workspace_id: actor.workspaceId,
            kind: 'member',
            token_hash: hashLinkToken(token),
            created_by: actor.principalId,
            email: email ? email : null,
            house_id: body.houseId ?? null,
            house_level: body.houseLevel ?? null,
            room_ids: [...new Set(body.roomIds)],
            expires_at: new Date(Date.now() + MEMBER_TTL_MS),
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        id = row.id;
      }
      const row = await tx
        .selectFrom('invitation')
        .select(COLUMNS)
        .where('id', '=', id)
        .executeTakeFirstOrThrow();
      const path = body.kind === 'password_reset' ? 'reset' : 'invite';
      return { status: 201, body: { invitation: toDto(row), link: `${base}/${path}#${token}` } };
    },
  );
}

async function expireDue(db: Db | Tx, workspaceId: string): Promise<void> {
  await db
    .updateTable('invitation')
    .set({ state: 'expired' })
    .where('workspace_id', '=', workspaceId)
    .where('state', '=', 'pending')
    .where('expires_at', '<=', new Date())
    .execute();
}

/**
 * Invitations the actor may see: workspace admins see every member and reset invitation of the
 * workspace; others see those they created or whose House they administer.
 */
function visibleTo(db: Db | Tx, actor: Actor) {
  let q = db
    .selectFrom('invitation as i')
    .leftJoin('house_grant as g', (j) =>
      j.onRef('g.house_id', '=', 'i.house_id').on('g.principal_id', '=', actor.principalId),
    )
    .where('i.workspace_id', '=', actor.workspaceId)
    .where('i.kind', 'in', ['member', 'password_reset']);
  if (!actor.isAdmin) {
    q = q.where((eb) =>
      eb.or([eb('i.created_by', '=', actor.principalId), eb('g.is_admin', '=', true)]),
    );
  }
  return q;
}

/** `GET /invitations`: pending invitations, newest first. Never carries a token or link. */
export async function listInvitations(db: Db, actor: Actor): Promise<InvitationDto[]> {
  await expireDue(db, actor.workspaceId);
  const rows = await visibleTo(db, actor)
    .select([
      'i.id',
      'i.kind',
      'i.state',
      'i.email',
      'i.house_id',
      'i.house_level',
      'i.room_ids',
      'i.target_principal_id',
      'i.expires_at',
      'i.created_at',
    ])
    .where('i.state', '=', 'pending')
    .orderBy('i.created_at', 'desc')
    .orderBy('i.id', 'desc')
    .execute();
  return rows.map(toDto);
}

/** `DELETE /invitations/:id`: 204; an invitation the actor cannot see is `not_found`, a used one `conflict`. */
export function revokeInvitationCommand(
  db: Db,
  actor: Actor,
  invitationId: string,
  commandKey: string,
): Promise<CommandOutcome<null>> {
  const authorize = async (d: Db): Promise<void> => {
    const row = await visibleTo(d, actor)
      .select('i.id')
      .where('i.id', '=', invitationId)
      .executeTakeFirst();
    if (!row) throw notFound();
  };
  return runCommand<null>(
    db,
    {
      principalId: actor.principalId,
      commandKey,
      routeId: REVOKE_INVITATION_ROUTE_ID,
      authorize,
      params: { id: invitationId },
    },
    async (tx) => {
      const inv = await tx
        .selectFrom('invitation')
        .select(['state', 'expires_at'])
        .where('id', '=', invitationId)
        .where('workspace_id', '=', actor.workspaceId)
        .forUpdate()
        .executeTakeFirst();
      if (!inv) throw notFound();
      if (inv.state === 'pending' && inv.expires_at.getTime() <= Date.now()) {
        // Expired behaves as not found (ruling 16); the flip happens on the next list or preview.
        throw notFound();
      }
      if (inv.state !== 'pending') {
        throw new KoinosError('conflict', 'This invitation is no longer pending', {
          current: { state: inv.state },
        });
      }
      await tx
        .updateTable('invitation')
        .set({ state: 'revoked' })
        .where('id', '=', invitationId)
        .execute();
      return { status: 204, body: null };
    },
  );
}
