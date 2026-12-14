import { describe, expect, it } from 'vitest';
import { escapeBelongsToOverlay } from './escape.js';

/** A stand-in element whose ancestors match the given selectors. */
const inside = (...matches: string[]) => ({
  closest: (selector: string) => (matches.some((m) => selector.includes(m)) ? {} : null),
});

describe('escapeBelongsToOverlay', () => {
  it('is true inside a dialog', () => {
    expect(escapeBelongsToOverlay(inside('dialog'))).toBe(true);
  });
  it('is true on an expanded popover trigger and inside an open popover', () => {
    expect(escapeBelongsToOverlay(inside('[aria-expanded="true"]'))).toBe(true);
    expect(escapeBelongsToOverlay(inside('[data-state="open"]'))).toBe(true);
  });
  it('is false for plain panel content and for no element', () => {
    expect(escapeBelongsToOverlay(inside())).toBe(false);
    expect(escapeBelongsToOverlay(null)).toBe(false);
  });
});
