import { describe, expect, it } from 'vitest';
import { CROCKFORD, newAccountLinkCode, normalizeAccountLinkCode } from './crockford.js';

describe('Crockford link codes', () => {
  it('uses the alphabet without I, L, O and U and is 8 characters long', () => {
    expect(CROCKFORD).toHaveLength(32);
    for (const bad of 'ILOU') expect(CROCKFORD).not.toContain(bad);
    for (let i = 0; i < 200; i++) {
      expect(newAccountLinkCode()).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
    }
  });

  it('is not constant', () => {
    expect(new Set(Array.from({ length: 50 }, newAccountLinkCode)).size).toBeGreaterThan(40);
  });

  it('normalizes case, aliases (O to 0, I and L to 1) and separators', () => {
    expect(normalizeAccountLinkCode('abcd-efgh')).toBe('ABCDEFGH');
    expect(normalizeAccountLinkCode(' oil0 1234 ')).toBe('01101234');
  });

  it('returns null for something that is not a code', () => {
    expect(normalizeAccountLinkCode('short')).toBeNull();
    expect(normalizeAccountLinkCode('ABCDEFGU')).toBeNull();
    expect(normalizeAccountLinkCode('x'.repeat(43))).toBeNull();
  });
});
