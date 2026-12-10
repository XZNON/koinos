import type { DecisionDto, DecisionRevisionDto } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { decisionRows } from './panel-state.js';

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const rev = (n: number, over: Partial<DecisionRevisionDto> = {}): DecisionRevisionDto => ({
  id: id(100 + n),
  decisionId: id(1),
  revNo: n,
  value: `value ${n}`,
  rationale: '',
  sourceMessageIds: [],
  status: 'proposed',
  supersedesRevisionId: null,
  proposedBy: id(50),
  proposedInRunId: null,
  decidedBy: null,
  decidedAt: null,
  createdAt: '2026-12-10T10:00:00.000Z',
  ...over,
});
const decision = (over: Partial<DecisionDto> = {}): DecisionDto => ({
  id: id(1),
  roomId: id(2),
  key: 'api-style',
  releaseScope: 'room',
  headRevNo: 1,
  head: rev(1, { status: 'approved' }),
  revisions: [rev(1, { status: 'approved' }), rev(2)],
  viewer: { canApprove: false, canPropose: true },
  ...over,
});

describe('decisionRows', () => {
  it('Approve and Reject only when the server says canApprove', () => {
    expect(decisionRows([decision()], id(9))[0]?.proposed[0]?.buttons).toEqual([]);
    const authority = decision({ viewer: { canApprove: true, canPropose: true } });
    expect(decisionRows([authority], id(9))[0]?.proposed[0]?.buttons).toEqual([
      'approve',
      'reject',
    ]);
  });

  it('Withdraw is offered on the viewer’s own proposal', () => {
    expect(decisionRows([decision()], id(50))[0]?.proposed[0]?.buttons).toEqual(['withdraw']);
  });

  it('the expected head is the approved head the viewer saw, and history holds decided revisions', () => {
    const row = decisionRows([decision()], id(9))[0];
    expect(row?.expectedHeadRevNo).toBe(1);
    expect(row?.headLine).toBe('v1: value 1');
    expect(row?.history.map((r) => r.revNo)).toEqual([1]);
  });

  it('a key with no approved head says so and expects head 0', () => {
    const row = decisionRows(
      [decision({ headRevNo: 0, head: null, revisions: [rev(1)] })],
      id(9),
    )[0];
    expect(row?.headLine).toBe('No approved revision yet');
    expect(row?.expectedHeadRevNo).toBe(0);
  });
});
