import { describe, expect, it } from 'vitest';
import { gutterTime } from './time.js';

describe('gutterTime', () => {
  it('has no AM/PM mark and no line break', () => {
    const out = gutterTime(new Date(2026, 11, 10, 13, 26).toISOString());
    expect(out).toMatch(/^\d{1,2}[:.]26$/);
    expect(out).not.toMatch(/[AP]M/i);
    expect(out).not.toContain('\n');
  });
});
