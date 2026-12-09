import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hashRunToken, mintRunToken } from './token.js';

describe('mintRunToken', () => {
  it('INV-30 token has prefix kr_, 32 random bytes, and only its SHA-256 is stored', () => {
    const a = mintRunToken();
    const b = mintRunToken();
    expect(a.token.startsWith('kr_')).toBe(true);
    expect(Buffer.from(a.token.slice(3), 'base64url')).toHaveLength(32);
    expect(a.token).not.toBe(b.token);
    expect(a.hash).toHaveLength(32);
    expect(a.hash.equals(createHash('sha256').update(a.token).digest())).toBe(true);
    expect(hashRunToken(a.token).equals(a.hash)).toBe(true);
    expect(a.hash.toString('utf8')).not.toContain(a.token);
  });
});
