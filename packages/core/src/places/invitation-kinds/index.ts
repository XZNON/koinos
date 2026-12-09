import type { AcceptInvitationBody, InvitationKind } from '@koinos/contracts';
import type { Db } from '@koinos/db';
import { KoinosError } from '../../errors.js';
import { hashLinkToken } from '../link-tokens.js';
import { acceptMemberInvitation, expireIfDue, type AcceptedInvitation } from '../invitations.js';
import { acceptPasswordReset } from './password-reset.js';

export type AcceptHandler = (db: Db, body: AcceptInvitationBody) => Promise<AcceptedInvitation>;

/**
 * Append-only registry (11, shared-file rules): invitation kind to its accept handler. S2b adds
 * `password_reset`, S3 adds `account_link`. A kind without a handler is not acceptable.
 */
export const INVITATION_KINDS: Partial<Record<InvitationKind, AcceptHandler>> = {
  member: acceptMemberInvitation,
  password_reset: acceptPasswordReset,
};

/** Accepts the invitation behind `body.token` with the handler of its kind. */
export async function acceptInvitation(
  db: Db,
  body: AcceptInvitationBody,
): Promise<AcceptedInvitation> {
  await expireIfDue(db, hashLinkToken(body.token));
  const inv = await db
    .selectFrom('invitation')
    .select(['kind', 'state', 'expires_at'])
    .where('token_hash', '=', hashLinkToken(body.token))
    .executeTakeFirst();
  if (!inv || inv.state !== 'pending' || inv.expires_at.getTime() <= Date.now()) {
    throw new KoinosError('not_found', 'This invitation is not valid');
  }
  const handler = INVITATION_KINDS[inv.kind as InvitationKind];
  if (!handler) {
    throw new KoinosError('validation_failed', 'This invitation cannot be accepted here');
  }
  return handler(db, body);
}
