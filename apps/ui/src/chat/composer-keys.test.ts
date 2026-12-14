import { describe, expect, it } from 'vitest';
import { decideKey, isExactHighlight, type KeyInput } from './composer-keys.js';

const base: KeyInput = {
  key: 'Enter',
  shiftKey: false,
  isComposing: false,
  suggestionCount: 0,
  activeIndex: 0,
  exactMatch: false,
};
const key = (over: Partial<KeyInput>): KeyInput => ({ ...base, ...over });

describe('decideKey', () => {
  it('Enter sends', () => {
    expect(decideKey(base)).toEqual({ type: 'send' });
  });

  it('Shift+Enter leaves the browser to add a new line', () => {
    expect(decideKey(key({ shiftKey: true }))).toEqual({ type: 'none' });
  });

  it('ignores Enter during IME composition, and the legacy keyCode 229 key', () => {
    expect(decideKey(key({ isComposing: true }))).toEqual({ type: 'none' });
    expect(decideKey(key({ key: 'Process' }))).toEqual({ type: 'none' });
  });

  it('treats keyCode 229 as composing (Safari confirms with isComposing false)', () => {
    expect(decideKey(key({ keyCode: 229 }))).toEqual({ type: 'none' });
  });

  it('swallows a held Enter: no pick, no send', () => {
    expect(decideKey(key({ repeat: true }))).toEqual({ type: 'ignore' });
    expect(decideKey(key({ repeat: true, suggestionCount: 2 }))).toEqual({ type: 'ignore' });
    expect(decideKey(key({ repeat: true, shiftKey: true }))).toEqual({ type: 'none' });
  });

  it('leaves ordinary keys alone', () => {
    expect(decideKey(key({ key: 'a' }))).toEqual({ type: 'none' });
    expect(decideKey(key({ key: 'ArrowDown' }))).toEqual({ type: 'none' });
    expect(decideKey(key({ key: 'Tab' }))).toEqual({ type: 'none' });
    expect(decideKey(key({ key: 'Escape' }))).toEqual({ type: 'none' });
  });

  describe('with the suggestions open', () => {
    const open = { suggestionCount: 3, activeIndex: 1 };

    it('moves with Up and Down and wraps', () => {
      expect(decideKey(key({ ...open, key: 'ArrowDown' }))).toEqual({ type: 'move', index: 2 });
      expect(decideKey(key({ ...open, key: 'ArrowDown', activeIndex: 2 }))).toEqual({
        type: 'move',
        index: 0,
      });
      expect(decideKey(key({ ...open, key: 'ArrowUp' }))).toEqual({ type: 'move', index: 0 });
      expect(decideKey(key({ ...open, key: 'ArrowUp', activeIndex: 0 }))).toEqual({
        type: 'move',
        index: 2,
      });
    });

    it('Enter and Tab pick the highlighted agent instead of sending', () => {
      expect(decideKey(key(open))).toEqual({ type: 'pick', index: 1 });
      expect(decideKey(key({ ...open, key: 'Tab' }))).toEqual({ type: 'pick', index: 1 });
    });

    it('Escape closes the list', () => {
      expect(decideKey(key({ ...open, key: 'Escape' }))).toEqual({ type: 'close' });
    });

    it('a fully typed name sends on Enter', () => {
      expect(decideKey(key({ ...open, exactMatch: true }))).toEqual({ type: 'send' });
    });

    it('Shift+Enter still adds a new line', () => {
      expect(decideKey(key({ ...open, shiftKey: true }))).toEqual({ type: 'none' });
    });

    it('stays out of the way during IME composition', () => {
      expect(decideKey(key({ ...open, isComposing: true }))).toEqual({ type: 'none' });
      expect(decideKey(key({ ...open, key: 'ArrowDown', isComposing: true }))).toEqual({
        type: 'none',
      });
    });

    it('clamps a stale index', () => {
      expect(decideKey(key({ ...open, activeIndex: 9 }))).toEqual({ type: 'pick', index: 2 });
    });
  });
});

describe('isExactHighlight', () => {
  const list = [{ name: 'Front' }, { name: 'Front End' }];
  it('is true only for the highlighted suggestion', () => {
    expect(isExactHighlight('Front', list, 0)).toBe(true);
    expect(isExactHighlight('front', list, 0)).toBe(true);
    expect(isExactHighlight('Front', list, 1)).toBe(false);
    expect(isExactHighlight(null, list, 0)).toBe(false);
    expect(isExactHighlight('Front', [], 0)).toBe(false);
  });
});
