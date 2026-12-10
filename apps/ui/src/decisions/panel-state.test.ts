import type { DecisionDto, DecisionRevisionDto } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { decisionRows, revisionLine } from './panel-state.js';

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

const can = (over: Partial<NonNullable<DecisionRevisionDto['viewerCan']>>) => ({
  approve: false,
  reject: false,
  withdraw: false,
  ...over,
});

describe('decisionRows', () => {
  it('buttons come only from the server viewerCan flags, never from ids or roles', () => {
    const none = decision({ revisions: [rev(2, { viewerCan: can({}) })] });
    expect(decisionRows([none])[0]?.proposed[0]?.buttons).toEqual([]);
    // Even the proposer's own revision shows no Withdraw unless the server says so.
    const own = decision({ viewer: { canApprove: true, canPropose: true }, revisions: [rev(2)] });
    expect(decisionRows([own])[0]?.proposed[0]?.buttons).toEqual([]);
    const authority = decision({
      revisions: [rev(2, { viewerCan: can({ approve: true, reject: true, withdraw: true }) })],
    });
    expect(decisionRows([authority])[0]?.proposed[0]?.buttons).toEqual([
      'approve',
      'reject',
      'withdraw',
    ]);
    const proposer = decision({ revisions: [rev(2, { viewerCan: can({ withdraw: true }) })] });
    expect(decisionRows([proposer])[0]?.proposed[0]?.buttons).toEqual(['withdraw']);
  });

  it('the expected head is the approved head the viewer saw, and history holds decided revisions', () => {
    const row = decisionRows([decision()])[0];
    expect(row?.expectedHeadRevNo).toBe(1);
    expect(row?.headLine).toBe('v1: value 1');
    expect(row?.history.map((r) => r.revNo)).toEqual([1]);
  });

  it('a key with no approved head says so and expects head 0', () => {
    const row = decisionRows([decision({ headRevNo: 0, head: null, revisions: [rev(1)] })])[0];
    expect(row?.headLine).toBe('No approved revision yet');
    expect(row?.expectedHeadRevNo).toBe(0);
  });
});

describe('revisionLine', () => {
  const person = {
    id: id(7),
    kind: 'user',
    displayName: 'Ben',
    simulated: false,
    actsFor: null,
  } as const;
  const agent = {
    id: id(8),
    kind: 'agent',
    displayName: 'Master',
    simulated: false,
    actsFor: null,
  } as const;

  it('names a person by display name and an agent with an Agent label', () => {
    expect(revisionLine(rev(2, { proposer: person }))).toBe('Proposed v2 by Ben: value 2');
    expect(revisionLine(rev(2, { proposer: agent }))).toBe(
      'Proposed v2 by Master (Agent): value 2',
    );
  });

  it('a decided revision names the decider and the proposer', () => {
    expect(revisionLine(rev(1, { status: 'approved', proposer: agent, decider: person }))).toBe(
      'v1 approved by Ben, proposed by Master (Agent): value 1',
    );
  });
});
