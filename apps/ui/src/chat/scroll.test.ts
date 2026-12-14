import { describe, expect, it } from 'vitest';
import { NEAR_BOTTOM_PX, isNearBottom, followNewest, followAfterScroll } from './scroll.js';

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

describe('followAfterScroll', () => {
  const box = (scrollTop: number, scrollHeight = 1000) => ({
    scrollHeight,
    scrollTop,
    clientHeight: 400,
  });
  it('keeps following when content grew after a programmatic scroll to the end', () => {
    // Scrolled to 600 of 1000; then the content grew to 1500 and the scroll event arrives.
    expect(followAfterScroll({ box: box(600, 1500), lastTop: 600, following: true })).toBe(true);
  });
  it('stops following when the reader scrolls up', () => {
    expect(followAfterScroll({ box: box(300), lastTop: 600, following: true })).toBe(false);
  });
  it('stays not following while the reader scrolls down part way', () => {
    expect(followAfterScroll({ box: box(400), lastTop: 300, following: false })).toBe(false);
  });
  it('follows again on reaching the bottom', () => {
    expect(followAfterScroll({ box: box(600), lastTop: 400, following: false })).toBe(true);
  });
});
