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
  it('is true inside an agent card and on or inside an open info popover', () => {
    expect(escapeBelongsToOverlay(inside('[role="dialog"]'))).toBe(true);
    expect(escapeBelongsToOverlay(inside('[data-overlay]'))).toBe(true);
  });
  it('is false for a disclosure that is merely expanded, such as Edit roles', () => {
    const el = { closest: (selector: string) => (selector.includes('aria-expanded') ? {} : null) };
    expect(escapeBelongsToOverlay(el)).toBe(false);
  });
  it('is false for plain panel content and for no element', () => {
    expect(escapeBelongsToOverlay(inside())).toBe(false);
    expect(escapeBelongsToOverlay(null)).toBe(false);
  });
});
