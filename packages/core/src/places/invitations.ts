import {
  InvitationKind,
  type AcceptInvitationBody,
  type InvitationPreviewDto,
} from '@koinos/contracts';
import { withTx, type Db } from '@koinos/db';
import { hashPassword, verifyPassword } from '../auth/password.js';
import type { Actor } from '../authz/actor.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { createHome } from './homes.js';
import { canonicalToken } from './invitation-kinds/index.js';
import { hashLinkToken, newLinkToken } from './link-tokens.js';

/** Member invitations last 7 days (DN-7). */
export const MEMBER_INVITATION_TTL_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface CreateMemberInvitationInput {
  workspaceId: string;
  /** The inviting principal: a workspace admin, or the workspace's `system` principal (CLI). */
  createdBy: string;
  email?: string;
  grantsAdmin?: boolean;
  houseId?: string;
  houseLevel?: 'full' | 'explicit';
  roomIds?: string[];
  now?: Date;
}

export interface CreatedInvitation {
  id: string;
  /** The one-time secret. It is returned to the inviter once and never stored or logged. */
  token: string;
  expiresAt: Date;
}

/** Creates a pending member invitation (05 Invitation, `invite`). Only the token hash is stored. */
export async function createMemberInvitation(
  db: Db,
  input: CreateMemberInvitationInput,
): Promise<CreatedInvitation> {
  const inviter = await db
    .selectFrom('principal')
    .select(['kind', 'is_admin'])
    .where('id', '=', input.createdBy)
    .where('workspace_id', '=', input.workspaceId)
    .where('status', '=', 'active')
    .executeTakeFirst();
  if (!inviter || !(inviter.kind === 'system' || inviter.is_admin)) {
    throw new KoinosError('forbidden', 'Only a workspace admin can invite');
  }
  if ((input.houseId === undefined) !== (input.houseLevel === undefined)) {
    throw new KoinosError('validation_failed', 'houseId and houseLevel go together');
  }
  const email = input.email?.trim();
  const token = newLinkToken();
  const expiresAt = new Date(
    (input.now ?? new Date()).getTime() + MEMBER_INVITATION_TTL_DAYS * DAY_MS,
  );
  const row = await db
    .insertInto('invitation')
    .values({
      workspace_id: input.workspaceId,
      kind: 'member',
      token_hash: hashLinkToken(token),
      created_by: input.createdBy,
      email: email ? email : null,
      house_id: input.houseId ?? null,
      house_level: input.houseLevel ?? null,
      room_ids: input.roomIds ?? [],
      grants_admin: input.grantsAdmin ?? false,
      expires_at: expiresAt,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return { id: row.id, token, expiresAt };
}

/**
 * Flips a pending invitation past `expires_at` to `expired` (ruling 16: lazily when touched, no
 * job). Runs outside the caller's failing transaction so the flip persists.
 */
export async function expireIfDue(db: Db, tokenHash: Buffer): Promise<void> {
  await db
    .updateTable('invitation')
    .set({ state: 'expired' })
    .where('token_hash', '=', tokenHash)
    .where('state', '=', 'pending')
    .where('expires_at', '<=', new Date())
    .execute();
}

/** `not_found` for an unknown, used, revoked or expired token (06). */
export async function previewInvitation(db: Db, token: string): Promise<InvitationPreviewDto> {
  await expireIfDue(db, hashLinkToken(canonicalToken(token)));
  const row = await db
    .selectFrom('invitation as i')
    .innerJoin('workspace as w', 'w.id', 'i.workspace_id')
    .leftJoin('house as h', 'h.id', 'i.house_id')
    .select([
      'i.kind',
      'i.email',
      'i.expires_at',
      'w.name as workspace_name',
      'h.name as house_name',
    ])
    .where('i.token_hash', '=', hashLinkToken(canonicalToken(token)))
    .where('i.state', '=', 'pending')
    .where('i.expires_at', '>', new Date())
    .executeTakeFirst();
  if (!row) throw new KoinosError('not_found', 'This invitation is not valid');
  return {
    kind: InvitationKind.parse(row.kind),
    workspaceName: row.workspace_name,
    ...(row.house_name ? { houseName: row.house_name } : {}),
    ...(row.email ? { email: row.email } : {}),
    expiresAt: row.expires_at.toISOString(),
  };
}

export interface AcceptedInvitation {
  userAccountId: string;
  actor: Actor;
  homeRoomId: string;
}

const isUniqueViolation = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505';

/**
 * Accepts a member invitation (05 Invitation, `accept`): finds or creates the account, creates the
 * principal (an admin when the invitation grants it), its Home, and the House grant and room rows
 * the invitation names, and marks the invitation `accepted`, in one transaction. When the
 * invitation carries an email, the supplied email must match it case-insensitively (`forbidden`).
 * The caller creates the session.
 */
export async function acceptMemberInvitation(
  db: Db,
  body: AcceptInvitationBody,
): Promise<AcceptedInvitation> {
  try {
    return await withTx(db, async (tx) => {
      const inv = await tx
        .selectFrom('invitation')
        .selectAll()
        .where('token_hash', '=', hashLinkToken(body.token))
        .forUpdate()
        .executeTakeFirst();
      if (!inv || inv.state !== 'pending' || inv.expires_at.getTime() <= Date.now()) {
        throw new KoinosError('not_found', 'This invitation is not valid');
      }
      if (inv.kind !== 'member') {
        throw new KoinosError('validation_failed', 'Only member invitations are supported here');
      }
      const supplied = body.email?.trim();
      if (inv.email && supplied && inv.email.toLowerCase() !== supplied.toLowerCase()) {
        throw new KoinosError('forbidden', 'This invitation was sent to a different email');
      }
      const email = inv.email ?? supplied;
      if (!email) throw new KoinosError('validation_failed', 'An email is required');

      const existing = await tx
        .selectFrom('user_account')
        .select(['id', 'password_hash', 'disabled_at'])
        .where((eb) => eb(eb.fn('lower', ['email']), '=', email.toLowerCase()))
        .executeTakeFirst();

      let userAccountId: string;
      if (existing) {
        if (
          existing.disabled_at !== null ||
          !body.password ||
          !(await verifyPassword(existing.password_hash, body.password))
        ) {
          throw new KoinosError('unauthenticated', 'Email or password is incorrect');
        }
        userAccountId = existing.id;
        const member = await tx
          .selectFrom('principal')
          .select('id')
          .where('workspace_id', '=', inv.workspace_id)
          .where('user_account_id', '=', userAccountId)
          .executeTakeFirst();
        if (member) throw new KoinosError('conflict', 'You are already a member of this workspace');
      } else {
        if (!body.password) {
          throw new KoinosError('validation_failed', 'A password is required for a new account');
        }
        const account = await tx
          .insertInto('user_account')
          .values({ email, password_hash: await hashPassword(body.password) })
          .returning('id')
          .executeTakeFirstOrThrow();
        userAccountId = account.id;
      }

      const principal = await tx
        .insertInto('principal')
        .values({
          workspace_id: inv.workspace_id,
          kind: 'user',
          display_name: body.displayName?.trim() || email.split('@')[0] || email,
          is_admin: inv.grants_admin,
          user_account_id: userAccountId,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const home = await createHome(tx, {
        workspaceId: inv.workspace_id,
        ownerPrincipalId: principal.id,
      });

      if (inv.house_id && inv.house_level) {
        await tx
          .insertInto('house_grant')
          .values({
            workspace_id: inv.workspace_id,
            house_id: inv.house_id,
            principal_id: principal.id,
            level: inv.house_level,
          })
          .execute();
      }
      for (const roomId of inv.room_ids) {
        await tx
          .insertInto('room_member')
          .values({
            workspace_id: inv.workspace_id,
            room_id: roomId,
            principal_id: principal.id,
            access: 'direct',
            added_by: inv.created_by,
          })
          .onConflict((oc) => oc.columns(['room_id', 'principal_id']).doNothing())
          .execute();
        // The new row is a membership change like any other (INV-23).
        await appendEvent(tx, {
          workspaceId: inv.workspace_id,
          roomId,
          kind: 'room_member.set',
          subjectKind: 'room_member',
          subjectId: principal.id,
          actorPrincipalId: inv.created_by,
          realPrincipalId: inv.created_by,
          payload: { principalId: principal.id, access: 'direct', roles: [] },
        });
      }

      await tx
        .updateTable('invitation')
        .set({ state: 'accepted', accepted_by: principal.id, accepted_at: new Date() })
        .where('id', '=', inv.id)
        .execute();

      return {
        userAccountId,
        homeRoomId: home.roomId,
        actor: {
          principalId: principal.id,
          realPrincipalId: principal.id,
          workspaceId: inv.workspace_id,
          kind: 'user',
          isAdmin: inv.grants_admin,
        },
      };
    });
  } catch (err) {
    // Two accepts racing on one new email: the loser sees the account the winner created.
    if (isUniqueViolation(err)) throw new KoinosError('conflict', 'Please try again');
    throw err;
  }
}
