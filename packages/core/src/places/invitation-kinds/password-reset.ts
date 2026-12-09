import type { AcceptInvitationBody } from '@koinos/contracts';
import { withTx, type Db } from '@koinos/db';
import { hashPassword } from '../../auth/password.js';
import { KoinosError } from '../../errors.js';
import { hashLinkToken } from '../link-tokens.js';
import type { AcceptedInvitation } from '../invitations.js';

/**
 * Accepts a `password_reset` invitation (05 Invitation): sets a new argon2id hash, deletes every
 * `auth_session` of the account in every workspace, marks the invitation `accepted` and any other
 * pending reset of the same principal `revoked`, in one transaction. The caller creates the new
 * session. An email in the body must match the invitation's, case-insensitively (`forbidden`).
 */
export async function acceptPasswordReset(
  db: Db,
  body: AcceptInvitationBody,
): Promise<AcceptedInvitation> {
  if (!body.password) throw new KoinosError('validation_failed', 'A new password is required');
  const passwordHash = await hashPassword(body.password);
  return withTx(db, async (tx) => {
    const inv = await tx
      .selectFrom('invitation')
      .selectAll()
      .where('token_hash', '=', hashLinkToken(body.token))
      .forUpdate()
      .executeTakeFirst();
    if (
      !inv ||
      inv.kind !== 'password_reset' ||
      inv.state !== 'pending' ||
      inv.expires_at.getTime() <= Date.now() ||
      !inv.target_principal_id
    ) {
      throw new KoinosError('not_found', 'This invitation is not valid');
    }
    const supplied = body.email?.trim();
    if (inv.email && supplied && inv.email.toLowerCase() !== supplied.toLowerCase()) {
      throw new KoinosError('forbidden', 'This invitation was sent to a different email');
    }
    const target = await tx
      .selectFrom('principal as p')
      .innerJoin('user_account as a', 'a.id', 'p.user_account_id')
      .select(['p.id', 'p.is_admin', 'a.id as account_id'])
      .where('p.id', '=', inv.target_principal_id)
      .where('p.workspace_id', '=', inv.workspace_id)
      .where('p.status', '=', 'active')
      .where('a.disabled_at', 'is', null)
      .executeTakeFirst();
    if (!target) throw new KoinosError('not_found', 'This invitation is not valid');

    // Ruling 19 at accept: a link made by a workspace admin must not reach an account that has
    // since joined another workspace. The operator's (system principal's) links are exempt.
    const creator = await tx
      .selectFrom('principal')
      .select('kind')
      .where('id', '=', inv.created_by)
      .where('workspace_id', '=', inv.workspace_id)
      .executeTakeFirst();
    if (creator?.kind !== 'system') {
      const elsewhere = await tx
        .selectFrom('principal')
        .select('id')
        .where('user_account_id', '=', target.account_id)
        .where('workspace_id', '<>', inv.workspace_id)
        .where('status', '=', 'active')
        .executeTakeFirst();
      if (elsewhere) throw new KoinosError('not_found', 'This invitation is not valid');
    }

    await tx
      .updateTable('user_account')
      .set({ password_hash: passwordHash })
      .where('id', '=', target.account_id)
      .execute();
    await tx.deleteFrom('auth_session').where('user_account_id', '=', target.account_id).execute();
    await tx
      .updateTable('invitation')
      .set({ state: 'accepted', accepted_by: target.id, accepted_at: new Date() })
      .where('id', '=', inv.id)
      .execute();
    await tx
      .updateTable('invitation')
      .set({ state: 'revoked' })
      .where('workspace_id', '=', inv.workspace_id)
      .where('kind', '=', 'password_reset')
      .where('target_principal_id', '=', target.id)
      .where('state', '=', 'pending')
      .execute();
    const home = await tx
      .selectFrom('room')
      .select('id')
      .where('workspace_id', '=', inv.workspace_id)
      .where('kind', '=', 'home')
      .where('owner_principal_id', '=', target.id)
      .executeTakeFirst();
    return {
      userAccountId: target.account_id,
      homeRoomId: home?.id ?? '',
      actor: {
        principalId: target.id,
        realPrincipalId: target.id,
        workspaceId: inv.workspace_id,
        kind: 'user',
        isAdmin: target.is_admin,
      },
    };
  });
}
