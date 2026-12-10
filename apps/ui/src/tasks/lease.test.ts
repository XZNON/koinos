import { describe, expect, it } from 'vitest';
import { externalAttemptLabel, lateResultLabel, leaseCountdown } from './lease.js';

const names = { agent: 'Claude Code', person: 'Asha' };
const now = new Date('2026-06-01T10:00:01.000Z');
const live = {
  state: 'running' as const,
  outcome: null,
  leaseExpiresAt: '2026-06-01T10:10:00.000Z',
  lateResults: [],
};

describe('external attempt row', () => {
  it('counts down the lease', () => {
    expect(externalAttemptLabel(live, names, now)).toBe(
      'Claimed by Claude Code for Asha · lease ends in 09:59',
    );
    expect(leaseCountdown('2026-06-01T10:10:00.000Z', new Date('2026-06-01T11:00:00.000Z'))).toBe(
      '00:00',
    );
  });

  it('shows the fence and late results after expiry', () => {
    const fenced = { ...live, state: 'ended' as const, outcome: 'fenced' as const };
    expect(externalAttemptLabel(fenced, names, now)).toBe('Lease expired · attempt fenced');
    expect(lateResultLabel(2)).toBe('Late result from attempt 2 · evidence only');
  });
});
