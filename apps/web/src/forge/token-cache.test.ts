import { createFakeClock } from '@koinos/testkit';
import { describe, expect, it } from 'vitest';
import { SYSTEM_TOKEN_TTL_MS, USER_TOKEN_TTL_MS, createTokenCache } from './token-cache.js';

const MIN = 60_000;

function setup() {
  const clock = createFakeClock();
  return { clock, cache: createTokenCache(() => clock.now().getTime()) };
}

describe('token cache (09 §2.4)', () => {
  it('a user token is usable for 60 min after it was seen, not after', () => {
    const { clock, cache } = setup();
    cache.putUser('i', 'a', 'tok');
    clock.advance(USER_TOKEN_TTL_MS - 1);
    expect(cache.getUser('i', 'a')).toBe('tok');
    clock.advance(2);
    expect(cache.getUser('i', 'a')).toBeUndefined();
  });

  it('a system token is usable for 90 min, not after', () => {
    const { clock, cache } = setup();
    cache.putSystem('i', 'sys');
    clock.advance(89 * MIN);
    expect(cache.getSystem('i')).toBe('sys');
    clock.advance(SYSTEM_TOKEN_TTL_MS - 89 * MIN + 1);
    expect(cache.getSystem('i')).toBeUndefined();
  });

  it('evict removes the token', () => {
    const { cache } = setup();
    cache.putUser('i', 'a', 'tok');
    cache.putSystem('i', 'sys');
    cache.evictUser('i', 'a');
    cache.evictSystem('i');
    expect(cache.getUser('i', 'a')).toBeUndefined();
    expect(cache.getSystem('i')).toBeUndefined();
  });

  it('keys never cross installations or accounts', () => {
    const { cache } = setup();
    cache.putUser('i1', 'a1', 'one');
    expect(cache.getUser('i1', 'a2')).toBeUndefined();
    expect(cache.getUser('i2', 'a1')).toBeUndefined();
    cache.putUser('i', 'a|b', 'x');
    expect(cache.getUser('i|a', 'b')).toBeUndefined();
  });

  it('evictInstallation drops that installation only', () => {
    const { cache } = setup();
    cache.putUser('i1', 'a', 'one');
    cache.putUser('i2', 'a', 'two');
    cache.putSystem('i1', 's1');
    cache.evictInstallation('i1');
    expect(cache.getUser('i1', 'a')).toBeUndefined();
    expect(cache.getSystem('i1')).toBeUndefined();
    expect(cache.getUser('i2', 'a')).toBe('two');
  });
});
