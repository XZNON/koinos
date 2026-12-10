import { NO_HANDOFF_VIEWER_CAN, OfferHandoffBody } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import {
  leaseExpiryOnAccept,
  mayReceive,
  nextState,
  stateAfterAccessLoss,
  viewerCanOf,
} from './rules.js';

describe('viewerCanOf', () => {
  const parties = { fromId: 'asha', toId: 'casey' };
  const lease = (state: 'offered' | 'active' | 'returned') => ({
    kind: 'lease' as const,
    state,
    ...parties,
  });
  it('gives the recipient accept, decline and return, and the grantor cancel and revoke', () => {
    expect(viewerCanOf(lease('offered'), 'casey')).toMatchObject({ accept: true, decline: true });
    expect(viewerCanOf(lease('offered'), 'asha')).toMatchObject({ cancel: true, accept: false });
    expect(viewerCanOf(lease('active'), 'casey')).toMatchObject({ return: true, accept: false });
    expect(viewerCanOf(lease('active'), 'asha')).toMatchObject({ revoke: true, cancel: false });
    expect(viewerCanOf(lease('returned'), 'asha')).toEqual(NO_HANDOFF_VIEWER_CAN);
    expect(viewerCanOf(lease('offered'), 'ben')).toEqual(NO_HANDOFF_VIEWER_CAN);
    expect(viewerCanOf(lease('offered'), undefined)).toEqual(NO_HANDOFF_VIEWER_CAN);
  });
  it('lets a transfer in pending_checkpoint be declined or cancelled, never accepted again', () => {
    const t = { kind: 'transfer' as const, state: 'pending_checkpoint' as const, ...parties };
    expect(viewerCanOf(t, 'casey')).toMatchObject({ accept: false, decline: true });
    expect(viewerCanOf(t, 'asha')).toMatchObject({ cancel: true, revoke: false });
  });
});

describe('lease transitions (05)', () => {
  it('follows the lease table', () => {
    expect(nextState('accept', 'lease', 'offered')).toBe('active');
    expect(nextState('decline', 'lease', 'offered')).toBe('declined');
    expect(nextState('cancel', 'lease', 'offered')).toBe('cancelled');
    expect(nextState('expire_offer', 'lease', 'offered')).toBe('expired');
    expect(nextState('return', 'lease', 'active')).toBe('returned');
    expect(nextState('revoke', 'lease', 'active')).toBe('revoked');
    expect(nextState('expire_lease', 'lease', 'active')).toBe('expired');
  });

  it('refuses every other pair, and a transfer cannot be accepted here (S8b)', () => {
    expect(nextState('accept', 'lease', 'active')).toBeNull();
    expect(nextState('return', 'lease', 'offered')).toBeNull();
    expect(nextState('revoke', 'lease', 'returned')).toBeNull();
    expect(nextState('expire_lease', 'lease', 'returned')).toBeNull();
    expect(nextState('accept', 'transfer', 'offered')).toBeNull();
    expect(nextState('decline', 'transfer', 'offered')).toBe('declined');
  });

  it('access loss cancels an offer and revokes an active lease', () => {
    expect(stateAfterAccessLoss('offered')).toBe('cancelled');
    expect(stateAfterAccessLoss('pending_checkpoint')).toBe('cancelled');
    expect(stateAfterAccessLoss('active')).toBe('revoked');
    expect(stateAfterAccessLoss('returned')).toBeNull();
  });
});

describe('lease arithmetic (Q2)', () => {
  it('restarts the stored length at the accept time', () => {
    const created = new Date('2026-12-10T10:00:00Z');
    const stored = new Date('2026-12-10T10:45:00Z');
    const accepted = new Date('2026-12-10T12:00:00Z');
    expect(leaseExpiryOnAccept(created, stored, accepted).toISOString()).toBe(
      '2026-12-10T12:45:00.000Z',
    );
  });
});

describe('recipients and the offer body', () => {
  it('only an active person may receive (Q9)', () => {
    expect(mayReceive({ kind: 'user', status: 'active' })).toBe(true);
    expect(mayReceive({ kind: 'agent', status: 'active' })).toBe(false);
    expect(mayReceive({ kind: 'user', status: 'disabled' })).toBe(false);
  });

  const base = {
    commandKey: '01900000-0000-7000-8000-000000000001',
    kind: 'lease',
    toPrincipalId: '11111111-1111-4111-8111-111111111111',
    expectedGeneration: 0,
  } as const;
  const id = '22222222-2222-4222-8222-222222222222';

  it('needs exactly one target and leaseMinutes only for a lease, at most 240', () => {
    expect(OfferHandoffBody.safeParse({ ...base, roomId: id }).success).toBe(true);
    expect(OfferHandoffBody.safeParse({ ...base }).success).toBe(false);
    expect(OfferHandoffBody.safeParse({ ...base, roomId: id, taskId: id }).success).toBe(false);
    expect(OfferHandoffBody.safeParse({ ...base, roomId: id, leaseMinutes: 240 }).success).toBe(
      true,
    );
    expect(OfferHandoffBody.safeParse({ ...base, roomId: id, leaseMinutes: 241 }).success).toBe(
      false,
    );
    expect(
      OfferHandoffBody.safeParse({ ...base, kind: 'transfer', roomId: id, leaseMinutes: 5 })
        .success,
    ).toBe(false);
  });
});
