import { NO_HANDOFF_VIEWER_CAN, type HandoffDto, type PrincipalRef } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { controlBarView, type ControlBarTarget } from './control-bar.js';

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const person = (n: number, displayName: string): PrincipalRef => ({
  id: id(n),
  kind: 'user',
  displayName,
  simulated: false,
  actsFor: null,
});
const asha = person(1, 'Asha');
const casey = person(2, 'Casey');
const at = (iso: string) => `at ${iso.slice(11, 16)}`;

const handoff = (over: Partial<HandoffDto>): HandoffDto => ({
  id: id(9),
  kind: 'lease',
  target: { kind: 'room', id: id(5), name: 'Launch' },
  roomId: id(5),
  from: asha,
  to: casey,
  state: 'offered',
  expectedGeneration: 0,
  offerExpiresAt: '2026-12-11T10:00:00.000Z',
  viewerCan: NO_HANDOFF_VIEWER_CAN,
  ...over,
});
const target = (over: Partial<ControlBarTarget> = {}): ControlBarTarget => ({
  kind: 'room',
  controller: asha,
  offerControl: false,
  ...over,
});
const view = (t: ControlBarTarget) => controlBarView(t, at);

describe('controlBarView (10 §4.5)', () => {
  it('the lead with nothing open sees "You lead" and Offer control', () => {
    expect(view(target({ offerControl: true }))).toEqual({
      text: 'You lead',
      actions: [{ kind: 'offer', label: 'Offer control…' }],
    });
  });

  it('a task owner sees "You own this task"', () => {
    expect(view(target({ kind: 'task', offerControl: true })).text).toBe('You own this task');
  });

  it('the holder sees the end time and Return', () => {
    const h = handoff({
      state: 'active',
      leaseExpiresAt: '2026-12-10T15:30:00.000Z',
      viewerCan: { ...NO_HANDOFF_VIEWER_CAN, return: true },
    });
    expect(view(target({ controller: casey, openHandoff: h }))).toEqual({
      text: 'You have control until at 15:30',
      actions: [{ kind: 'return', label: 'Return' }],
    });
  });

  it('the owner sees who holds control and Take back', () => {
    const h = handoff({
      state: 'active',
      leaseExpiresAt: '2026-12-10T15:30:00.000Z',
      viewerCan: { ...NO_HANDOFF_VIEWER_CAN, revoke: true },
    });
    expect(view(target({ controller: casey, openHandoff: h }))).toEqual({
      text: 'Casey has control until at 15:30',
      actions: [{ kind: 'revoke', label: 'Take back' }],
    });
  });

  it('anyone else sees who is in control, with no buttons', () => {
    const h = handoff({ state: 'active', leaseExpiresAt: '2026-12-10T15:30:00.000Z' });
    expect(view(target({ controller: casey, openHandoff: h }))).toEqual({
      text: 'Casey is in control',
      actions: [],
    });
    expect(view(target({ controller: asha }))).toEqual({ text: 'Asha is in control', actions: [] });
  });

  it('shows nothing about control when the room has no controller', () => {
    expect(view(target({ controller: null }))).toEqual({
      text: 'Nobody is in control',
      actions: [],
    });
  });

  it('the grantor sees the open offer with its expiry and Cancel', () => {
    const h = handoff({ viewerCan: { ...NO_HANDOFF_VIEWER_CAN, cancel: true } });
    expect(view(target({ openHandoff: h }))).toEqual({
      text: 'Offered to Casey · expires at 10:00',
      actions: [{ kind: 'cancel', label: 'Cancel' }],
    });
  });

  it('words a transfer offer as a transfer', () => {
    const h = handoff({ kind: 'transfer', viewerCan: { ...NO_HANDOFF_VIEWER_CAN, cancel: true } });
    expect(view(target({ openHandoff: h })).text).toBe(
      'Transfer offered to Casey · expires at 10:00',
    );
  });

  it('the recipient is pointed to the offer; others see the current controller', () => {
    const forRecipient = handoff({ viewerCan: { ...NO_HANDOFF_VIEWER_CAN, accept: true } });
    expect(view(target({ openHandoff: forRecipient }))).toEqual({
      text: 'Asha offered you control · expires at 10:00',
      actions: [{ kind: 'review', label: 'Review offer' }],
    });
    expect(view(target({ openHandoff: handoff({}) }))).toEqual({
      text: 'Asha is in control · an offer to Casey is open',
      actions: [],
    });
  });

  it('a transfer waiting for running work offers Cancel to the grantor only', () => {
    const waiting = handoff({
      kind: 'transfer',
      state: 'pending_checkpoint',
      viewerCan: { ...NO_HANDOFF_VIEWER_CAN, cancel: true },
    });
    expect(view(target({ openHandoff: waiting }))).toEqual({
      text: 'Transfer to Casey waits for running work',
      actions: [{ kind: 'cancel', label: 'Cancel' }],
    });
    expect(
      view(target({ openHandoff: { ...waiting, viewerCan: NO_HANDOFF_VIEWER_CAN } })).actions,
    ).toEqual([]);
  });
});
