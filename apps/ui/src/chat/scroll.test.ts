import { describe, expect, it } from 'vitest';
import { NEAR_BOTTOM_PX, isNearBottom, followNewest } from './scroll.js';

describe('isNearBottom', () => {
  it('is true at the bottom and within the threshold', () => {
    expect(isNearBottom({ scrollHeight: 1000, scrollTop: 600, clientHeight: 400 })).toBe(true);
    expect(
      isNearBottom({ scrollHeight: 1000, scrollTop: 600 - NEAR_BOTTOM_PX, clientHeight: 400 }),
    ).toBe(true);
  });
  it('is false once scrolled further up', () => {
    expect(
      isNearBottom({ scrollHeight: 1000, scrollTop: 599 - NEAR_BOTTOM_PX, clientHeight: 400 }),
    ).toBe(false);
  });
  it('is true when everything fits', () => {
    expect(isNearBottom({ scrollHeight: 300, scrollTop: 0, clientHeight: 400 })).toBe(true);
  });
});

describe('followNewest', () => {
  it('follows when near the bottom or when the viewer sent the newest message', () => {
    expect(followNewest({ nearBottom: true, newestIsOwn: false })).toBe(true);
    expect(followNewest({ nearBottom: false, newestIsOwn: true })).toBe(true);
  });
  it('leaves the position alone otherwise', () => {
    expect(followNewest({ nearBottom: false, newestIsOwn: false })).toBe(false);
  });
});
