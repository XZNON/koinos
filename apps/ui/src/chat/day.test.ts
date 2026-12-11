import { describe, expect, it } from 'vitest';
import { dayKey, dayLabel } from './day.js';

const noon = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12).toISOString();

describe('day grouping', () => {
  it('gives messages of one local day the same key', () => {
    expect(dayKey(noon(2026, 12, 10))).toBe(dayKey(new Date(2026, 11, 10, 1).toISOString()));
    expect(dayKey(noon(2026, 12, 10))).not.toBe(dayKey(noon(2026, 12, 11)));
  });

  it('labels today and yesterday', () => {
    const now = new Date(2026, 11, 11, 15);
    expect(dayLabel(noon(2026, 12, 11), now)).toBe('Today');
    expect(dayLabel(noon(2026, 12, 10), now)).toBe('Yesterday');
    expect(dayLabel(noon(2026, 12, 1), now)).not.toMatch(/Today|Yesterday/);
  });
});
