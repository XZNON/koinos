import {
  NO_HANDOFF_VIEWER_CAN,
  type HandoffKind,
  type HandoffState,
  type HandoffViewerCan,
} from '@koinos/contracts';

/** The states in which a handoff is open: at most one per target (`handoff_one_open_per_target_uq`). */
export const OPEN_STATES: readonly HandoffState[] = ['offered', 'active', 'pending_checkpoint'];

export type HandoffEvent =
  | 'accept'
  | 'accept_transfer'
  | 'settle'
  | 'decline'
  | 'cancel'
  | 'return'
  | 'revoke'
  | 'expire_offer'
  | 'expire_lease';

export type HandoffActorRole = 'recipient' | 'grantor' | 'system';

interface Rule {
  from: readonly HandoffState[];
  to: HandoffState;
  by: HandoffActorRole;
  /** The 05 lease table applies to this kind only. */
  kind?: HandoffKind;
}

/** 05 Handoff: control lease (all rows), plus the offer rows a transfer shares. */
export const RULES = {
  accept: { from: ['offered'], to: 'active', by: 'recipient', kind: 'lease' },
  // A transfer waits in `pending_checkpoint` until its target is quiet (05, 08 §1); the recipient or
  // the grantor can still end it there, and so can the offer's expiry (#36 S8b).
  accept_transfer: {
    from: ['offered'],
    to: 'pending_checkpoint',
    by: 'recipient',
    kind: 'transfer',
  },
  settle: { from: ['pending_checkpoint'], to: 'accepted', by: 'system', kind: 'transfer' },
  decline: { from: ['offered', 'pending_checkpoint'], to: 'declined', by: 'recipient' },
  cancel: { from: ['offered', 'pending_checkpoint'], to: 'cancelled', by: 'grantor' },
  return: { from: ['active'], to: 'returned', by: 'recipient', kind: 'lease' },
  revoke: { from: ['active'], to: 'revoked', by: 'grantor', kind: 'lease' },
  expire_offer: { from: ['offered', 'pending_checkpoint'], to: 'expired', by: 'system' },
  expire_lease: { from: ['active'], to: 'expired', by: 'system', kind: 'lease' },
} as const satisfies Record<HandoffEvent, Rule>;

/** The state an event leads to, or null when it does not apply to `from` (a `409 conflict`). */
export function nextState(
  event: HandoffEvent,
  kind: HandoffKind,
  from: HandoffState,
): HandoffState | null {
  const rule: Rule = RULES[event];
  if (rule.kind && rule.kind !== kind) return null;
  return rule.from.includes(from) ? rule.to : null;
}

/** An access loss ends an open handoff: an offer is cancelled, an active lease revoked (Q10). */
export function stateAfterAccessLoss(from: HandoffState): HandoffState | null {
  if (from === 'offered' || from === 'pending_checkpoint') return 'cancelled';
  if (from === 'active') return 'revoked';
  return null;
}

/**
 * Lease length (Q2): the offer stores `lease_expires_at = created_at + length`; accepting restarts
 * that length from the accept time. No duration column is needed.
 */
export function leaseExpiryOnAccept(
  createdAt: Date,
  storedLeaseExpiresAt: Date,
  acceptedAt: Date,
): Date {
  return new Date(acceptedAt.getTime() + (storedLeaseExpiresAt.getTime() - createdAt.getTime()));
}

/** Who may receive control or ownership (Q9): an active person; an agent never. */
export function mayReceive(principal: { kind: string; status: string }): boolean {
  return principal.kind === 'user' && principal.status === 'active';
}

/** What `viewerId` may do to a handoff in `state`: the same table the commands check (05). */
export function viewerCanOf(
  h: {
    kind: HandoffKind;
    state: HandoffState;
    fromId: string;
    toId: string;
    offerExpiresAt: Date;
    /** The generation the offer saw. */
    expectedGeneration: number;
    /** The target's generation now: `control_generation` for a lease, `ownership_generation` for a transfer. */
    currentGeneration: number;
  },
  viewerId: string | undefined,
  now: Date,
): HandoffViewerCan {
  if (!viewerId) return { ...NO_HANDOFF_VIEWER_CAN };
  const recipient = viewerId === h.toId;
  const grantor = viewerId === h.fromId;
  const acceptEvent = h.kind === 'lease' ? 'accept' : 'accept_transfer';
  const ok = (e: HandoffEvent) => nextState(e, h.kind, h.state) !== null;
  return {
    // The accept command refuses an expired offer (409 conflict) and a stale generation (409 stale_generation).
    accept:
      recipient &&
      ok(acceptEvent) &&
      now < h.offerExpiresAt &&
      h.expectedGeneration === h.currentGeneration,
    decline: recipient && ok('decline'),
    cancel: grantor && ok('cancel'),
    return: recipient && ok('return'),
    revoke: grantor && ok('revoke'),
  };
}
