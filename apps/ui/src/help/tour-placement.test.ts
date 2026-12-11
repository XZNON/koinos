import { describe, expect, it } from 'vitest';
import { cardPosition } from './tour-placement.js';

const viewport = { width: 1280, height: 720 };
const H = 200;

describe('cardPosition', () => {
  it('stays bottom-right without target or composer', () => {
    expect(cardPosition(null, null, viewport, H)).toEqual({ left: 944, top: 504 });
  });
  it('lifts above a visible composer when there is no target', () => {
    const composer = { left: 300, top: 640, right: 1260, bottom: 710 };
    expect(cardPosition(null, composer, viewport, H)).toEqual({ left: 944, top: 432 });
  });
  it('ignores a composer that is off screen', () => {
    const composer = { left: 300, top: 900, right: 1260, bottom: 960 };
    expect(cardPosition(null, composer, viewport, H)).toEqual({ left: 944, top: 504 });
  });
  it('anchors below a target in the upper half, right-aligned', () => {
    const tabs = { left: 250, top: 50, right: 700, bottom: 90 };
    expect(cardPosition(tabs, null, viewport, H)).toEqual({ left: 380, top: 98 });
  });
  it('anchors above a target in the lower half', () => {
    const target = { left: 300, top: 600, right: 1000, bottom: 680 };
    expect(cardPosition(target, null, viewport, H)).toEqual({ left: 680, top: 392 });
  });
  it('clamps inside the viewport with a 16 px margin', () => {
    const target = { left: 0, top: 0, right: 100, bottom: 20 };
    expect(cardPosition(target, null, viewport, H)).toEqual({ left: 16, top: 28 });
    const low = { left: 1200, top: 700, right: 1400, bottom: 740 };
    const pos = cardPosition(low, null, viewport, H);
    expect(pos.left).toBe(944);
    expect(pos.top).toBe(492);
  });
});
