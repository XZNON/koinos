import type { DecisionDto, DecisionRevisionDto } from '@koinos/contracts';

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
 * The decisions panel rows (10 §2). Approve and Reject come from the server's `viewer.canApprove`;
 * Withdraw is offered on the viewer's own proposals and the server refuses anyone else.
 */
export function decisionRows(decisions: readonly DecisionDto[], viewerId: string): DecisionRow[] {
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
          ...(decision.viewer.canApprove ? (['approve', 'reject'] as const) : []),
          ...(revision.proposedBy === viewerId ? (['withdraw'] as const) : []),
        ],
      })),
    history: decision.revisions.filter((r) => r.status !== 'proposed'),
  }));
}

export const WHO_CAN_CREATE =
  'Anyone in this room can propose a decision. Only people with the decision authority approve it.';
