import type { DecisionDto, DecisionRevisionDto, PrincipalRef } from '@koinos/contracts';
import { attribute } from '../lib/attribution.js';

export type RevisionButtonId = 'approve' | 'reject' | 'withdraw';

export interface RevisionRow {
  revision: DecisionRevisionDto;
  buttons: RevisionButtonId[];
}

export interface DecisionRow {
  decision: DecisionDto;
  headLine: string;
  /** Sent with Approve: the head the viewer saw (a moved head is `head_moved`). */
  expectedHeadRevNo: number;
  proposed: RevisionRow[];
  history: DecisionRevisionDto[];
}

/**
 * The decisions panel rows (10 §2). Every button comes from the server's per-revision `viewerCan`.
 */
export function decisionRows(decisions: readonly DecisionDto[]): DecisionRow[] {
  return decisions.map((decision) => ({
    decision,
    headLine: decision.head
      ? `v${decision.head.revNo}: ${decision.head.value}`
      : 'No approved revision yet',
    expectedHeadRevNo: decision.headRevNo,
    proposed: decision.revisions
      .filter((r) => r.status === 'proposed')
      .map((revision) => ({
        revision,
        buttons: [
          ...(revision.viewerCan?.approve ? (['approve'] as const) : []),
          ...(revision.viewerCan?.reject ? (['reject'] as const) : []),
          ...(revision.viewerCan?.withdraw ? (['withdraw'] as const) : []),
        ],
      })),
    history: decision.revisions.filter((r) => r.status !== 'proposed'),
  }));
}

/** "Proposed v2 by Ben: value" or "v1 approved by Ben: value"; agents carry their label (10 §3). */
export function revisionLine(revision: DecisionRevisionDto): string {
  const who = (p: PrincipalRef | null | undefined): string => {
    if (!p) return 'someone';
    const a = attribute(p);
    return a.labels.length > 0 ? `${a.name} (${a.labels.join(', ')})` : a.name;
  };
  if (revision.status === 'proposed') {
    return `Proposed v${revision.revNo} by ${who(revision.proposer)}: ${revision.value}`;
  }
  return `v${revision.revNo} ${revision.status} by ${who(revision.decider)}, proposed by ${who(revision.proposer)}: ${revision.value}`;
}

export const WHO_CAN_CREATE =
  'Anyone in this room can propose a decision. Only people with the decision authority approve it.';
