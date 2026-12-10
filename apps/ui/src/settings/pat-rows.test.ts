import type { PatDto } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { onceTokenOf, patRowView } from './pat-rows.js';

const pat = (over: Partial<PatDto> = {}): PatDto => ({
  id: '0190c0de-0000-7000-8000-000000000001',
  name: 'laptop',
  agent: {
    id: '0190c0de-0000-7000-8000-000000000002',
    kind: 'external_agent',
    displayName: 'Claude Code',
    simulated: false,
    actsFor: { id: '0190c0de-0000-7000-8000-000000000003', displayName: 'Asha' },
  },
  createdAt: '2026-12-01T10:00:00.000Z',
  lastUsedAt: null,
  expiresAt: '2026-12-31T10:00:00.000Z',
  revokedAt: null,
  ...over,
});
const NOW = new Date('2026-12-10T10:00:00.000Z');

describe('token rows', () => {
  it('labels "<agent> for <person>" from acts_for and offers Revoke on an active token', () => {
    const row = patRowView(pat(), NOW);
    expect(row.label).toBe('Claude Code for Asha');
    expect(row).toMatchObject({ status: 'active', canRevoke: true, lastUsed: 'Never used' });
  });

  it('offers no Revoke on a revoked or expired token (server fields only)', () => {
    expect(patRowView(pat({ revokedAt: '2026-12-02T00:00:00.000Z' }), NOW)).toMatchObject({
      status: 'revoked',
      canRevoke: false,
    });
    expect(patRowView(pat({ expiresAt: '2026-12-05T00:00:00.000Z' }), NOW)).toMatchObject({
      status: 'expired',
      canRevoke: false,
    });
  });
});

describe('once token', () => {
  it('shows the secret when the server returned one, and says to create a new token on a replay', () => {
    expect(onceTokenOf({ token: 'kp_x', mcpUrl: 'u' })).toEqual({
      kind: 'shown',
      token: 'kp_x',
      mcpUrl: 'u',
    });
    expect(onceTokenOf({ mcpUrl: 'u' })).toEqual({ kind: 'replayed', mcpUrl: 'u' });
  });
});
