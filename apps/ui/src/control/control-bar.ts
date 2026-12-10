import type { HandoffDto, PrincipalRef } from '@koinos/contracts';

/** What the bar needs from a `RoomDto` or `TaskDto`: the server's controller and viewer fields. */
export interface ControlBarTarget {
  kind: 'room' | 'task';
  /** The effective controller as the server computed it (`controllerOf`); never derived here. */
  controller: PrincipalRef | null;
  /** `viewerCan.offerControl`: the viewer is the owner and nothing is open. */
  offerControl: boolean;
  openHandoff?: HandoffDto | undefined;
}

export type ControlAction =
  | { kind: 'offer'; label: string }
  | { kind: 'return'; label: string }
  | { kind: 'revoke'; label: string }
  | { kind: 'cancel'; label: string }
  | { kind: 'review'; label: string };

export interface ControlBarView {
  text: string;
  actions: ControlAction[];
}

/** hh:mm in the viewer's locale. */
export const clockTime = (iso: string): string =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/**
 * The control bar text of 10 §4.5. Every button comes from the handoff's `viewerCan` or the
 * target's `viewerCan.offerControl`; the bar never decides who may do what.
 */
export function controlBarView(
  target: ControlBarTarget,
  time: (iso: string) => string = clockTime,
): ControlBarView {
  const h = target.openHandoff;
  const who = target.controller?.displayName;
  const controlled = who ? `${who} is in control` : 'Nobody is in control';

  if (!h) {
    if (target.offerControl) {
      return {
        text: target.kind === 'task' ? 'You own this task' : 'You lead',
        actions: [{ kind: 'offer', label: 'Offer control…' }],
      };
    }
    return { text: controlled, actions: [] };
  }

  const mayCancel = h.viewerCan.cancel;
  const cancel: ControlAction[] = mayCancel ? [{ kind: 'cancel', label: 'Cancel' }] : [];
  const transfer = h.kind === 'transfer';

  if (h.state === 'active') {
    const until = h.leaseExpiresAt ? ` until ${time(h.leaseExpiresAt)}` : '';
    if (h.viewerCan.return) {
      return {
        text: `You have control${until}`,
        actions: [{ kind: 'return', label: 'Return' }],
      };
    }
    if (h.viewerCan.revoke) {
      return {
        text: `${h.to.displayName} has control${until}`,
        actions: [{ kind: 'revoke', label: 'Take back' }],
      };
    }
    return { text: controlled, actions: [] };
  }

  if (h.state === 'pending_checkpoint') {
    return { text: `Transfer to ${h.to.displayName} waits for running work`, actions: cancel };
  }

  // offered
  const expires = `expires ${time(h.offerExpiresAt)}`;
  if (mayCancel) {
    return {
      text: `${transfer ? 'Transfer offered' : 'Offered'} to ${h.to.displayName} · ${expires}`,
      actions: cancel,
    };
  }
  if (h.viewerCan.accept) {
    return {
      text: `${h.from.displayName} offered you ${transfer ? 'ownership' : 'control'} · ${expires}`,
      actions: [{ kind: 'review', label: 'Review offer' }],
    };
  }
  return { text: `${controlled} · an offer to ${h.to.displayName} is open`, actions: [] };
}
