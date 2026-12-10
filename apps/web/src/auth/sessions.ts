import { PrincipalKind } from '@koinos/contracts';
import type { Actor } from '@koinos/core';
import type { Db } from '@koinos/db';
import { createHash, randomBytes } from 'node:crypto';

export const SESSION_COOKIE = 'koinos_session';
/** Sessions last 30 days from the last request (02, DN-7). */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** `expires_at` is moved forward only when it lags by more than this, to spare a write per poll. */
const SLIDE_THRESHOLD_MS = 5 * 60 * 1000;

export const hashSessionToken = (token: string): Buffer =>
  createHash('sha256').update(token).digest();

export interface NewSession {
  userAccountId: string;
  workspaceId: string;
  principalId: string;
  now?: Date;
}

/** Creates a session and returns the raw token, which is only ever sent as a cookie. */
export async function createSession(db: Db, input: NewSession): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  const now = input.now ?? new Date();
  await db
    .insertInto('auth_session')
    .values({
      token_hash: hashSessionToken(token),
      user_account_id: input.userAccountId,
      workspace_id: input.workspaceId,
      principal_id: input.principalId,
      acting_principal_id: input.principalId,
      created_at: now,
      last_seen_at: now,
      expires_at: new Date(now.getTime() + SESSION_TTL_MS),
    })
    .execute();
  return token;
}

export interface ResolvedSession {
  tokenHash: Buffer;
  userAccountId: string;
  /** True when this request moved `expires_at`; the cookie's Max-Age must then be refreshed too. */
  slid: boolean;
  actor: Actor;
}

/**
 * Resolves a cookie token to its actor, or null for an unknown, expired or disabled session.
 * Moves the sliding expiry forward. The actor is the session's acting principal; the real
 * principal is the signed-in person (INV-01, 06 persona rule).
 */
export async function resolveSession(
  db: Db,
  token: string,
  now: Date = new Date(),
): Promise<ResolvedSession | null> {
  const tokenHash = hashSessionToken(token);
  const row = await db
    .selectFrom('auth_session as s')
    .innerJoin('user_account as a', 'a.id', 's.user_account_id')
    // The signed-in person must be active. The acting principal may be a deactivated persona:
    // the persona re-check answers that with 404 and a reset (S13 ruling 3), not 401.
    .innerJoin('principal as r', (j) =>
      j.onRef('r.id', '=', 's.principal_id').onRef('r.workspace_id', '=', 's.workspace_id'),
    )
    .innerJoin('principal as p', (j) =>
      j.onRef('p.id', '=', 's.acting_principal_id').onRef('p.workspace_id', '=', 's.workspace_id'),
    )
    .select([
      's.user_account_id',
      's.workspace_id',
      's.principal_id',
      's.acting_principal_id',
      's.expires_at',
      'p.kind',
      'p.is_admin',
    ])
    .where('s.token_hash', '=', tokenHash)
    .where('s.expires_at', '>', now)
    .where('a.disabled_at', 'is', null)
    .where('r.status', '=', 'active')
    .executeTakeFirst();
  if (!row) return null;
  const newExpiry = new Date(now.getTime() + SESSION_TTL_MS);
  const slid = newExpiry.getTime() - row.expires_at.getTime() > SLIDE_THRESHOLD_MS;
  if (slid) {
    await db
      .updateTable('auth_session')
      .set({ last_seen_at: now, expires_at: newExpiry })
      .where('token_hash', '=', tokenHash)
      .execute();
  }
  return {
    tokenHash,
    userAccountId: row.user_account_id,
    slid,
    actor: {
      principalId: row.acting_principal_id,
      realPrincipalId: row.principal_id,
      workspaceId: row.workspace_id,
      kind: PrincipalKind.parse(row.kind),
      isAdmin: row.is_admin,
    },
  };
}

/** Points a session at the principal it acts as; the signed-in person stays `principal_id` (06 Persona). */
export async function setActingPrincipal(
  db: Db,
  tokenHash: Buffer,
  actingPrincipalId: string,
): Promise<void> {
  await db
    .updateTable('auth_session')
    .set({ acting_principal_id: actingPrincipalId })
    .where('token_hash', '=', tokenHash)
    .execute();
}

export async function deleteSession(db: Db, tokenHash: Buffer): Promise<void> {
  await db.deleteFrom('auth_session').where('token_hash', '=', tokenHash).execute();
}

export interface CookieOptions {
  httpOnly: true;
  sameSite: 'lax';
  path: '/';
  secure: boolean;
}

export const cookieOptions = (secure: boolean): CookieOptions => ({
  httpOnly: true,
  sameSite: 'lax',
  path: '/',
  secure,
});
