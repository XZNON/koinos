import { describe, expect, it } from 'vitest';
import { verifyServiceToken } from './auth.js';

const TOKEN = 'a-service-token-value';

describe('INV-28 service token', () => {
  it('the right token is accepted', () => {
    expect(verifyServiceToken(`Bearer ${TOKEN}`, TOKEN)).toBe(true);
  });
  it('a wrong token, a wrong length, a missing header and a non-Bearer scheme are refused', () => {
    expect(verifyServiceToken('Bearer a-service-token-valuf', TOKEN)).toBe(false);
    expect(verifyServiceToken('Bearer short', TOKEN)).toBe(false);
    expect(verifyServiceToken(`Bearer ${TOKEN}extra`, TOKEN)).toBe(false);
    expect(verifyServiceToken(undefined, TOKEN)).toBe(false);
    expect(verifyServiceToken(`Basic ${TOKEN}`, TOKEN)).toBe(false);
    expect(verifyServiceToken(TOKEN, TOKEN)).toBe(false);
  });
  it('an unset or empty expected token never matches', () => {
    expect(verifyServiceToken('Bearer x', undefined)).toBe(false);
    expect(verifyServiceToken('Bearer x', '')).toBe(false);
  });
  it('the token never appears in a thrown message', () => {
    try {
      verifyServiceToken(`Bearer ${TOKEN}`, TOKEN);
    } catch (err) {
      expect((err as Error).message).not.toContain(TOKEN);
    }
  });
});
