import { hash, verify } from '@node-rs/argon2';

// @node-rs/argon2 hashes with argon2id by default, with OWASP-aligned memory and time cost (02).
export function hashPassword(password: string): Promise<string> {
  return hash(password);
}

/** False for a wrong password and for a malformed hash. */
export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}
