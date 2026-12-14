import { describe, expect, it } from 'vitest';
import { GROUP_WINDOW_MS, continuesGroup, type GroupEntry } from './group.js';

const at = (iso: string): GroupEntry => ({
  authorId: 'a',
  createdAt: iso,
  interrupted: false,
  labelled: false,
  authorLabelled: false,
});

describe('continuesGroup (same author within 5 minutes, same day, nothing between)', () => {
  const prev = at('2026-12-10T10:00:00.000Z');

  it('has no group at the start of the list', () => {
    expect(continuesGroup(null, prev)).toBe(false);
  });

  it('groups the same author inside the window', () => {
    expect(continuesGroup(prev, at('2026-12-10T10:04:59.000Z'))).toBe(true);
    expect(continuesGroup(prev, at('2026-12-10T10:00:00.000Z'))).toBe(true);
  });

  it('breaks at exactly 5 minutes and after', () => {
    expect(GROUP_WINDOW_MS).toBe(5 * 60_000);
    expect(continuesGroup(prev, at('2026-12-10T10:05:00.000Z'))).toBe(false);
    expect(continuesGroup(prev, at('2026-12-10T11:00:00.000Z'))).toBe(false);
  });

  it('breaks for another author', () => {
    expect(continuesGroup(prev, { ...at('2026-12-10T10:01:00.000Z'), authorId: 'b' })).toBe(false);
  });

  it('breaks across a day boundary even inside the window', () => {
    const lateLocal = new Date(2026, 11, 10, 23, 58, 0).toISOString();
    const earlyLocal = new Date(2026, 11, 11, 0, 1, 0).toISOString();
    expect(continuesGroup(at(lateLocal), at(earlyLocal))).toBe(false);
  });

  it('breaks when something sits between: chips or answers under the previous message', () => {
    expect(continuesGroup({ ...prev, interrupted: true }, at('2026-12-10T10:01:00.000Z'))).toBe(
      false,
    );
  });

  it('breaks when the later message carries a label', () => {
    expect(continuesGroup(prev, { ...at('2026-12-10T10:01:00.000Z'), labelled: true })).toBe(false);
  });

  it('breaks on a message dated before the previous one (server order, clock skew)', () => {
    expect(continuesGroup(prev, at('2026-12-10T09:59:00.000Z'))).toBe(false);
  });

  it('breaks on an unparsable time', () => {
    expect(continuesGroup(prev, at('not a date'))).toBe(false);
  });

  it('never groups an agent, external or simulated author (their labels stay visible)', () => {
    expect(continuesGroup(prev, { ...at('2026-12-10T10:01:00.000Z'), authorLabelled: true })).toBe(
      false,
    );
  });
});
