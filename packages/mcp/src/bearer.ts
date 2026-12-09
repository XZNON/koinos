import { authenticateRunToken, type Db, type RunAuth } from '@koinos/core';

/**
 * Resolves the `Authorization` header of a bridge request to a live run (INV-30). `null` means
 * 401 before any JSON-RPC handling: missing, malformed, unknown, revoked or ended tokens, and
 * `kp_` personal access tokens (not accepted until S11).
 */
export async function authenticateBearer(
  db: Db,
  header: string | undefined,
): Promise<RunAuth | null> {
  const match = header ? /^Bearer (\S+)$/.exec(header) : null;
  const token = match?.[1];
  if (!token) return null;
  return authenticateRunToken(db, token);
}
