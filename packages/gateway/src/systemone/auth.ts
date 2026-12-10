import { createHash, timingSafeEqual } from 'node:crypto';

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

/**
 * Whether an `Authorization` header carries the service token (12 §2 `KOINOS_SERVICE_TOKEN`).
 * Digests are compared with `timingSafeEqual`, so the length of the token never leaks. An empty
 * expected token never matches. Nothing here logs or throws the token.
 */
export function verifyServiceToken(
  header: string | undefined,
  expected: string | undefined,
): boolean {
  if (!expected) return false;
  const presented = /^Bearer (\S+)$/.exec(header ?? '')?.[1];
  if (!presented) return false;
  return timingSafeEqual(digest(presented), digest(expected));
}
