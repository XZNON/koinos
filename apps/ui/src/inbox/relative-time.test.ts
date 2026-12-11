import { describe, expect, it } from 'vitest';
import { relativeTime } from './relative-time.js';

const now = new Date('2026-12-11T12:00:00Z');

describe('relativeTime', () => {
  it('says just now under a minute', () => {
    expect(relativeTime('2026-12-11T11:59:30Z', now)).toBe('just now');
  });
  it('counts minutes, hours and days back', () => {
    expect(relativeTime('2026-12-11T11:55:00Z', now)).toBe('5 minutes ago');
    expect(relativeTime('2026-12-11T09:00:00Z', now)).toBe('3 hours ago');
    expect(relativeTime('2026-12-10T12:00:00Z', now)).toBe('yesterday');
    expect(relativeTime('2026-12-04T12:00:00Z', now)).toBe('7 days ago');
  });
  it('returns an empty string for an unreadable time', () => {
    expect(relativeTime('nope', now)).toBe('');
  });
});
