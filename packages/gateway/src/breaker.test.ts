import { describe, expect, it } from 'vitest';
import { Breakers } from './breaker.js';

describe('Breakers', () => {
  const setup = () => {
    let t = 0;
    const b = new Breakers(() => t);
    return { b, advance: (ms: number) => (t += ms) };
  };

  it('opens on the 5th consecutive failure, not the 4th, and rejects while open', () => {
    const { b } = setup();
    for (let i = 0; i < 4; i++) b.failure('p');
    expect(b.allow('p')).toBe(true);
    b.failure('p');
    expect(b.allow('p')).toBe(false);
  });

  it('goes half-open after 30 s with one trial; a success closes it, a failure reopens it', () => {
    const { b, advance } = setup();
    for (let i = 0; i < 5; i++) b.failure('p');
    advance(29_999);
    expect(b.allow('p')).toBe(false);
    advance(1);
    expect(b.allow('p')).toBe(true);
    expect(b.allow('p')).toBe(false);
    b.failure('p');
    expect(b.allow('p')).toBe(false);
    advance(30_000);
    expect(b.allow('p')).toBe(true);
    b.success('p');
    expect(b.allow('p')).toBe(true);
    expect(b.allow('p')).toBe(true);
  });

  it('a success resets the count, and providers are independent', () => {
    const { b } = setup();
    for (let i = 0; i < 4; i++) b.failure('p');
    b.success('p');
    for (let i = 0; i < 4; i++) b.failure('p');
    expect(b.allow('p')).toBe(true);
    for (let i = 0; i < 5; i++) b.failure('q');
    expect(b.allow('q')).toBe(false);
    expect(b.allow('p')).toBe(true);
  });

  it('release frees a half-open trial that ended in an abort, so the next call may try', () => {
    const { b, advance } = setup();
    for (let i = 0; i < 5; i++) b.failure('p');
    advance(30_000);
    expect(b.allow('p')).toBe(true);
    expect(b.allow('p')).toBe(false);
    b.release('p');
    expect(b.allow('p')).toBe(true);
  });
});
