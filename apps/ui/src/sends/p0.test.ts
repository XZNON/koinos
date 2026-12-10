import type { ActionDto, NotificationDto } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { p0BarView, RESOLVED_GREEN_MS, unknownSendP0s } from './p0.js';
import { SEND_AGAIN_ACK, sendAgainRequest } from './send-again.js';

const n = (over: Partial<NotificationDto>): NotificationDto => ({
  id: '00000000-0000-7000-8000-000000000001',
  priority: 0,
  kind: 'action.unknown',
  state: 'created',
  roomId: null,
  subjectKind: 'action',
  subjectId: '00000000-0000-4000-8000-000000000009',
  roomName: null,
  createdAt: '2026-12-10T10:00:00.000Z',
  seenAt: null,
  ...over,
});
const action = (over: Partial<ActionDto>): ActionDto =>
  ({
    state: 'unknown',
    viewer: { canCheckAgain: true, canSendAgain: true },
    target: { cloudId: 'c', issueKey: 'CKO-1' },
    discrepancy: null,
    ...over,
  }) as ActionDto;

describe('unknownSendP0s', () => {
  it('lists only unresolved P0 unknown-send notifications', () => {
    const items = [
      n({}),
      n({ id: '00000000-0000-7000-8000-000000000002', state: 'resolved' }),
      n({ id: '00000000-0000-7000-8000-000000000003', priority: 1 }),
      n({ id: '00000000-0000-7000-8000-000000000004', kind: 'action.posted' }),
      n({ id: '00000000-0000-7000-8000-000000000005', state: 'seen' }),
    ];
    expect(unknownSendP0s(items).map((p) => p.notificationId)).toEqual([
      '00000000-0000-7000-8000-000000000001',
      '00000000-0000-7000-8000-000000000005',
    ]);
  });
});

describe('p0BarView', () => {
  const ctx = { resolvedAt: null, now: 0 };
  it('tells the user, offers a check and says nothing resends', () => {
    const view = p0BarView(action({}), { ...ctx, forge: true });
    expect(view?.tone).toBe('red');
    expect(view?.text).toContain('could not confirm');
    expect(view?.text).toContain('Nothing will be sent again automatically');
    expect(view?.button).toEqual({ id: 'check_again', label: 'Check again' });
  });

  it('standalone sends the person to Jira instead', () => {
    expect(p0BarView(action({}), { ...ctx, forge: false })?.button?.label).toBe('Check in Jira');
  });

  it('hides Check again and Send again when the server does not allow them', () => {
    const viewer = { canCheckAgain: false, canSendAgain: false } as ActionDto['viewer'];
    const view = p0BarView(action({ viewer }), { ...ctx, forge: true });
    expect(view?.button).toBeNull();
    expect(view?.sendAgain).toBe(false);
  });

  it('offers Send again and Open <key> in Jira to a publisher', () => {
    const view = p0BarView(action({}), { ...ctx, forge: true });
    expect(view?.sendAgain).toBe(true);
    expect(view?.openInJira.label).toBe('Open CKO-1 in Jira');
  });

  it('shows the discrepancy lines for not_found and mismatch', () => {
    const a = p0BarView(action({ discrepancy: { kind: 'not_found' } }), { ...ctx, forge: true });
    const b = p0BarView(action({ discrepancy: { kind: 'mismatch' } }), { ...ctx, forge: true });
    expect(a?.lines[0]).toContain('no matching comment');
    expect(b?.lines[0]).toContain('does not match');
  });

  it('turns green for 10 s once posted, then disappears', () => {
    const posted = action({ state: 'posted' });
    expect(p0BarView(posted, { forge: true, resolvedAt: 1000, now: 1500 })?.tone).toBe('green');
    expect(
      p0BarView(posted, { forge: true, resolvedAt: 1000, now: 1000 + RESOLVED_GREEN_MS + 1 }),
    ).toBeNull();
  });

  it('other states show nothing', () => {
    expect(p0BarView(action({ state: 'failed' }), { ...ctx, forge: true })).toBeNull();
  });
});

describe('sendAgainRequest', () => {
  it('makes no request until the acknowledgement is ticked', () => {
    expect(sendAgainRequest(false)).toBeNull();
    expect(sendAgainRequest(true)).toEqual({ acknowledgeDuplicate: true });
    expect(SEND_AGAIN_ACK).toBe('I understand this may post a second comment');
  });
});
