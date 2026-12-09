import { createHash, randomBytes } from 'node:crypto';

/** A one-time link token: 32 random bytes, base64url. Only `hashLinkToken(token)` is stored. */
export function newLinkToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashLinkToken(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}
