import {
  authenticatePat,
  authenticateRunToken,
  PAT_PREFIX,
  type Db,
  type PatAuth,
  type RunAuth,
} from '@koinos/core';

export type BearerAuth = { kind: 'run'; run: RunAuth } | { kind: 'pat'; pat: PatAuth };

/**
 * Resolves the `Authorization` header of a bridge request to a live run (`kr_`, INV-30) or a
 * personal access token (`kp_`, D23). `null` means 401 before any JSON-RPC handling: missing,
 * malformed, unknown, revoked, expired or ended tokens, and a person or agent no longer active.
 */
export async function authenticateBearer(
  db: Db,
  header: string | undefined,
  now: Date = new Date(),
): Promise<BearerAuth | null> {
  const match = header ? /^Bearer (\S+)$/.exec(header) : null;
  const token = match?.[1];
  if (!token) return null;
  if (token.startsWith(PAT_PREFIX)) {
    const pat = await authenticatePat(db, token, now);
    return pat ? { kind: 'pat', pat } : null;
  }
  const run = await authenticateRunToken(db, token);
  return run ? { kind: 'run', run } : null;
}
