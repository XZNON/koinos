import { randomBytes } from 'node:crypto';

/** Crockford base32: digits and letters without I, L, O and U. */
export const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_LENGTH = 8;

/** An 8-character one-time account-link code (09 §2.3) from `crypto.randomBytes`. */
export function newAccountLinkCode(): string {
  const bytes = randomBytes(CODE_LENGTH);
  // 256 is a multiple of 32, so the modulo adds no bias.
  return Array.from(bytes, (b) => CROCKFORD[b % 32]).join('');
}

/**
 * The canonical form of what a person typed (ruling 13): upper case, spaces and hyphens dropped,
 * O read as 0 and I and L as 1. Null when the result is not an 8-character code, so link tokens of
 * other kinds pass through untouched.
 */
export function normalizeAccountLinkCode(input: string): string | null {
  const s = input
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  return s.length === CODE_LENGTH && [...s].every((c) => CROCKFORD.includes(c)) ? s : null;
}
