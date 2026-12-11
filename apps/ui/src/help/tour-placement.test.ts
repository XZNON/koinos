import { describe, expect, it } from 'vitest';
import { cardSide } from './tour-placement.js';

const viewport = { width: 1280, height: 720 };

describe('cardSide', () => {
  it('keeps bottom-right without a target', () => {
    expect(cardSide(null, viewport, 200)).toBe('right');
  });
  it('keeps bottom-right when the target is elsewhere', () => {
    expect(cardSide({ left: 0, top: 0, right: 200, bottom: 40 }, viewport, 200)).toBe('right');
  });
  it('moves bottom-left when the target sits under the card', () => {
    expect(cardSide({ left: 900, top: 600, right: 1270, bottom: 700 }, viewport, 200)).toBe('left');
  });
  it('does not move for a target just above the card', () => {
    expect(cardSide({ left: 900, top: 100, right: 1270, bottom: 500 }, viewport, 200)).toBe(
      'right',
    );
  });
});
