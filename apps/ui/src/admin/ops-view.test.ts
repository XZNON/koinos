import { describe, expect, it } from 'vitest';
import { formatAge, formatMicrousd, spendLine } from './ops-view.js';

describe('ops view formatting', () => {
  it('formats micro-USD', () => {
    expect(formatMicrousd(5_000_000)).toBe('$5.00');
    expect(formatMicrousd(1_234_500)).toBe('$1.2345');
    expect(formatMicrousd(0)).toBe('$0.00');
  });
  it('shows spend against the ceiling, with reserved only when there is some', () => {
    expect(spendLine({ ceiling: 5_000_000, spent: 1_200_000, reserved: 0 })).toBe('$1.20 of $5.00');
    expect(spendLine({ ceiling: 5_000_000, spent: 1_200_000, reserved: 100_000 })).toBe(
      '$1.20 of $5.00 (reserved $0.10)',
    );
  });
  it('formats ages', () => {
    expect(formatAge(null)).toBe('none queued');
    expect(formatAge(45)).toBe('45 s');
    expect(formatAge(180)).toBe('3 min');
    expect(formatAge(7500)).toBe('2 h 5 min');
    expect(formatAge(7200)).toBe('2 h');
  });
});
