import { describe, expect, it } from 'vitest';
import { activityKey, readActivityOpen, summarizeActivity, writeActivityOpen } from './activity.js';

function memory() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  };
}

describe('activity row', () => {
  it('is closed by default', () => {
    expect(readActivityOpen(memory(), 'r1')).toBe(false);
    expect(readActivityOpen(null, 'r1')).toBe(false);
  });

  it('opens, closes and remembers the choice per room', () => {
    const s = memory();
    writeActivityOpen(s, 'r1', true);
    expect(readActivityOpen(s, 'r1')).toBe(true);
    expect(readActivityOpen(s, 'r2')).toBe(false);
    writeActivityOpen(s, 'r1', false);
    expect(readActivityOpen(s, 'r1')).toBe(false);
    expect(activityKey('r1')).not.toBe(activityKey('r2'));
  });

  it('survives a throwing store', () => {
    const bad = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(readActivityOpen(bad, 'r1')).toBe(false);
    expect(() => writeActivityOpen(bad, 'r1', true)).not.toThrow();
  });

  it('counts lines and reports the newest time', () => {
    expect(summarizeActivity([])).toEqual({ count: 0, newestAt: null });
    expect(
      summarizeActivity([
        { at: '2026-12-22T08:00:00.000Z' },
        { at: '2026-12-22T09:30:00.000Z' },
        { at: '2026-12-22T09:00:00.000Z' },
      ]),
    ).toEqual({ count: 3, newestAt: '2026-12-22T09:30:00.000Z' });
  });
});
