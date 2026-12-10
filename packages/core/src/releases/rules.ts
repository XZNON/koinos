import type { PublicationState } from '@koinos/contracts';

/** The events of the 05 Publication table. */
export type PublicationEvent = 'release' | 'reject' | 'withdraw' | 'source_updated' | 'supersede';

/** 05 Publication as data: `from` and `event` give `to`. The actor guard is `releaseVerdict`. */
export const PUBLICATION_TRANSITIONS: readonly {
  from: PublicationState;
  event: PublicationEvent;
  to: PublicationState;
}[] = [
  { from: 'pending', event: 'release', to: 'released' },
  { from: 'pending', event: 'reject', to: 'rejected' },
  { from: 'released', event: 'source_updated', to: 'source_updated' },
  { from: 'source_updated', event: 'supersede', to: 'superseded' },
  { from: 'released', event: 'withdraw', to: 'withdrawn' },
  { from: 'source_updated', event: 'withdraw', to: 'withdrawn' },
];

/** The next state, or null when `event` is not allowed from `from` (a `conflict`). */
export function nextPublicationState(
  from: PublicationState,
  event: PublicationEvent,
): PublicationState | null {
  return PUBLICATION_TRANSITIONS.find((t) => t.from === from && t.event === event)?.to ?? null;
}

export type ReleaseVerdict =
  'ok' | 'forbidden' | 'not_pending' | 'body_mismatch' | 'source_updated';

export interface ReleaseFacts {
  state: PublicationState;
  /** The actor is `disclosure_owner` of the source room. */
  isOwner: boolean;
  pendingBody: string;
  submittedBody: string;
  /** A cited decision revision is no longer the approved head (ruling 5 on #45). */
  sourceChanged: boolean;
}

/**
 * Whether a release may proceed (05, ruling 5 on #45): the owner role first, then `pending`, then
 * the exact body, then the cited revisions. A known-outdated answer is never posted.
 */
export function releaseVerdict(f: ReleaseFacts): ReleaseVerdict {
  if (!f.isOwner) return 'forbidden';
  if (nextPublicationState(f.state, 'release') === null) return 'not_pending';
  if (f.pendingBody !== f.submittedBody) return 'body_mismatch';
  if (f.sourceChanged) return 'source_updated';
  return 'ok';
}
