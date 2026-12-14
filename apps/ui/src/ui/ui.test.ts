import { describe, expect, it } from 'vitest';
import { VARIANTS, buttonBase } from './Button.js';
import { cx } from './cx.js';
import { describedBy } from './describedBy.js';
import { fieldClass } from './fieldClass.js';
import { initials } from './initials.js';
import { tabClass } from './tabs.js';
import { toneClasses, type Tone } from './tone.js';

describe('initials', () => {
  it('takes the first letters of the first and last word', () => {
    expect(initials('Asha Rao')).toBe('AR');
    expect(initials('  ben   van der Berg ')).toBe('BB');
  });
  it('uses one letter for a single word and ? for none', () => {
    expect(initials('Casey')).toBe('C');
    expect(initials('   ')).toBe('?');
  });
  it('keeps a whole code point', () => {
    expect(initials('😀 Zed')).toBe('😀Z');
  });
});

describe('toneClasses', () => {
  const tones: Tone[] = [
    'neutral',
    'accent',
    'info',
    'success',
    'warning',
    'danger',
    'advisory',
    'p0',
  ];
  it('gives every tone its own classes with a background and a text colour', () => {
    const seen = new Set(tones.map(toneClasses));
    expect(seen.size).toBe(tones.length);
    for (const tone of tones) expect(toneClasses(tone)).toMatch(/bg-.* text-/);
  });
  it('keeps advisory and P0 on their own tokens, never a state tone', () => {
    expect(toneClasses('advisory')).toContain('advisory');
    expect(toneClasses('p0')).toContain('bg-p0');
    expect(toneClasses('p0')).not.toMatch(/white|red-/);
  });
});

describe('class helpers', () => {
  it('cx drops falsy parts', () => {
    expect(cx('a', false, null, undefined, 'b')).toBe('a b');
  });
  it('tabs never animate and mark the active one', () => {
    expect(tabClass(true)).toContain('border-accent');
    expect(tabClass(false)).not.toContain('border-accent');
    expect(tabClass(true)).not.toMatch(/transition|animate/);
  });
  it('a secondary button never carries both border-edge and border-transparent', () => {
    const secondary = buttonBase('secondary', false);
    expect(secondary).toContain('border-edge');
    expect(secondary).not.toContain('border-transparent');
    for (const v of ['primary', 'ghost', 'danger'] as const) {
      expect(VARIANTS[v]).toContain('border-transparent');
      expect(buttonBase(v, false)).not.toContain('border-edge');
    }
  });
  it('fields keep a visible border', () => {
    expect(fieldClass()).toContain('border-field-line');
    expect(fieldClass(true)).toContain('text-xs');
  });
});

describe('describedBy', () => {
  it('joins present ids and is undefined when none', () => {
    expect(describedBy('a', false, 'b')).toBe('a b');
    expect(describedBy(false, undefined)).toBeUndefined();
  });
});
