import type {
  AccountLinkDto,
  AccountLinkReplayDto,
  AcceptInvitationBody,
  CreateAccountLinkBody,
} from '@koinos/contracts';
import { withTx, type Db } from '@koinos/db';
import { hashPassword, verifyPassword } from '../auth/password.js';
import type { Actor } from '../authz/actor.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { hashLinkToken } from '../places/link-tokens.js';
import type { AcceptedInvitation } from '../places/invitations.js';
import { newAccountLinkCode, normalizeAccountLinkCode } from './crockford.js';

/** Account-link codes last 10 minutes (DN-3, DN-7). */
export const ACCOUNT_LINK_TTL_MS = 10 * 60 * 1000;

export const CREATE_ACCOUNT_LINK_ROUTE_ID = 'POST /account-links';

export interface CreateAccountLinkInput extends CreateAccountLinkBody {
  /** `KOINOS_PUBLIC_URL`: the standalone origin that serves `/link`. */
  publicOrigin: string;
  now?: Date;
}

const isUniqueViolation = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505';

/**
 * `POST /account-links` (09 §2.3): a one-time code for the Forge person `actor`, who then redeems
 * it in the standalone app. Only the code's hash is stored, and the receipt keeps the expiry
 * without the code or the URL that contains it (06 §Idempotency).
 */
export async function createAccountLink(
  db: Db,
  actor: Actor,
  input: CreateAccountLinkInput,
): Promise<CommandOutcome<AccountLinkDto | AccountLinkReplayDto>> {
  return runCommand<AccountLinkDto | AccountLinkReplayDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: input.commandKey,
      routeId: CREATE_ACCOUNT_LINK_ROUTE_ID,
      authorize: async (d) => {
        const p = await d
          .selectFrom('principal')
          .select('id')
          .where('id', '=', actor.principalId)
          .where('workspace_id', '=', actor.workspaceId)
          .where('kind', '=', 'user')
          .where('status', '=', 'active')
          .where('atlassian_account_id', 'is not', null)
          .executeTakeFirst();
        if (!p) throw new KoinosError('forbidden', 'Only a person signed in through Jira can link');
      },
      stripForReceipt: (body) => ({ expiresAt: body.expiresAt }),
    },
    async (tx) => {
      const target = await tx
        .selectFrom('principal')
        .select('user_account_id')
        .where('id', '=', actor.principalId)
        .forUpdate()
        .executeTakeFirstOrThrow();
      if (target.user_account_id) {
        throw new KoinosError('already_linked', 'This person already has a Koinos account');
      }
      const code = newAccountLinkCode();
      const expiresAt = new Date((input.now ?? new Date()).getTime() + ACCOUNT_LINK_TTL_MS);
      await tx
        .insertInto('invitation')
        .values({
          workspace_id: actor.workspaceId,
          kind: 'account_link',
          token_hash: hashLinkToken(code),
          created_by: actor.principalId,
          target_principal_id: actor.principalId,
          expires_at: expiresAt,
        })
        .execute();
      return {
        status: 201,
        body: {
          code,
          url: `${input.publicOrigin.replace(/\/+$/, '')}/link#${code}`,
          expiresAt: expiresAt.toISOString(),
        },
      };
    },
  );
}

/**
 * Redeems an account-link code (09 §2.3, 05 Invitation `accept`): attaches an existing account
 * (its password is checked) or a new one to the target principal the code names. The code binds
 * that principal only; nothing in the body can name another (INV-01). The caller creates the session.
 */
export async function acceptAccountLink(
  db: Db,
  body: AcceptInvitationBody,
): Promise<AcceptedInvitation> {
  const token = normalizeAccountLinkCode(body.token) ?? body.token;
  try {
    return await withTx(db, async (tx) => {
      const inv = await tx
        .selectFrom('invitation')
        .selectAll()
        .where('token_hash', '=', hashLinkToken(token))
        .forUpdate()
        .executeTakeFirst();
      if (
        !inv ||
        inv.kind !== 'account_link' ||
        inv.state !== 'pending' ||
        inv.expires_at.getTime() <= Date.now() ||
        !inv.target_principal_id
      ) {
        throw new KoinosError('not_found', 'This link code is not valid');
      }
      const email = body.email?.trim();
      if (!email) throw new KoinosError('validation_failed', 'An email is required');

      const target = await tx
        .selectFrom('principal')
        .select(['id', 'user_account_id', 'is_admin'])
        .where('id', '=', inv.target_principal_id)
        .where('workspace_id', '=', inv.workspace_id)
        .where('kind', '=', 'user')
        .where('status', '=', 'active')
        .forUpdate()
        .executeTakeFirst();
      if (!target) throw new KoinosError('not_found', 'This link code is not valid');
      if (target.user_account_id) {
        throw new KoinosError('already_linked', 'This person already has a Koinos account');
      }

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
        if (member) {
          throw new KoinosError('already_linked', 'This account is already in that workspace');
        }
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

      await tx
        .updateTable('principal')
        .set({ user_account_id: userAccountId })
        .where('id', '=', target.id)
        .execute();
      await tx
        .updateTable('invitation')
        .set({ state: 'accepted', accepted_by: target.id, accepted_at: new Date() })
        .where('id', '=', inv.id)
        .execute();
      const home = await tx
        .selectFrom('room')
        .select('id')
        .where('workspace_id', '=', inv.workspace_id)
        .where('kind', '=', 'home')
        .where('owner_principal_id', '=', target.id)
        .executeTakeFirst();
      if (!home) throw new KoinosError('internal', 'Home room is missing');
      return {
        userAccountId,
        homeRoomId: home.id,
        actor: {
          principalId: target.id,
          realPrincipalId: target.id,
          workspaceId: inv.workspace_id,
          kind: 'user',
          isAdmin: target.is_admin,
        },
      };
    });
  } catch (err) {
    // Two accepts racing on one new email: the loser sees the account the winner created.
    if (isUniqueViolation(err)) throw new KoinosError('conflict', 'Please try again');
    throw err;
  }
}
