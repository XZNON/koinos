import { CROCKFORD } from '@koinos/contracts';
import { randomBytes } from 'node:crypto';

export { CROCKFORD, normalizeAccountLinkCode } from '@koinos/contracts';

/** An 8-character one-time account-link code (09 §2.3) from `crypto.randomBytes`. */
export function newAccountLinkCode(): string {
  const bytes = randomBytes(8);
  // 256 is a multiple of 32, so the modulo adds no bias.
  return Array.from(bytes, (b) => CROCKFORD[b % 32]).join('');
}
