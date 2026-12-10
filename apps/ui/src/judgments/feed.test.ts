import type { EventDto } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { activeFor, applyJudgmentEvents, EMPTY_JUDGMENTS } from './feed.js';

const J1 = '11111111-1111-4111-8111-111111111111';
const J2 = '22222222-2222-4222-8222-222222222222';
const S1 = '33333333-3333-4333-8333-333333333333';
const S2 = '44444444-4444-4444-8444-444444444444';
const REF = {
  decisionId: '55555555-5555-4555-8555-555555555555',
  decisionRevisionId: '66666666-6666-4666-8666-666666666666',
  key: 'retry-rule',
  revNo: 2,
};
const actor = { id: 's', kind: 'system', displayName: 'Koinos', simulated: false, actsFor: null };

let seq = 0;
const ev = (kind: string, payload: Record<string, unknown>): EventDto =>
  ({
    seq: ++seq,
    kind,
    subjectKind: 'judgment',
    subjectId: String(payload.judgmentId),
    actor,
    realPrincipalId: 's',
    payload,
    createdAt: '2026-12-10T00:00:00.000Z',
  }) as unknown as EventDto;

const decided = (judgmentId: string, subjectId: string, over: Record<string, unknown> = {}) =>
  ev('judgment.decided', {
    judgmentId,
    op: 'conflict_warning',
    subjectKind: 'message',
    subjectId,
    label: 'conflicts',
    p: 0.99,
    refs: [REF],
    ...over,
  });
const dismissed = (judgmentId: string, subjectId: string) =>
  ev('judgment.dismissed', { judgmentId, subjectKind: 'message', subjectId });

describe('judgment fold (S12b)', () => {
  it('decided then dismissed -> hidden', () => {
    const s = applyJudgmentEvents(EMPTY_JUDGMENTS, [decided(J1, S1)]);
    expect(activeFor(s, 'message', S1)?.refs[0]?.key).toBe('retry-rule');
    const t = applyJudgmentEvents(s, [dismissed(J1, S1)]);
    expect(activeFor(t, 'message', S1)).toBeNull();
  });

  it('a redelivered event leaves the same state', () => {
    const events = [decided(J1, S1), dismissed(J1, S1)];
    const once = applyJudgmentEvents(EMPTY_JUDGMENTS, events);
    const twice = applyJudgmentEvents(once, events);
    expect(activeFor(twice, 'message', S1)).toBeNull();
    const d = decided(J2, S2);
    const a = applyJudgmentEvents(EMPTY_JUDGMENTS, [d]);
    expect(applyJudgmentEvents(a, [d])).toEqual(a);
  });

  it('a dismissal that arrives first still hides a later decided', () => {
    const s = applyJudgmentEvents(EMPTY_JUDGMENTS, [dismissed(J1, S1), decided(J1, S1)]);
    expect(activeFor(s, 'message', S1)).toBeNull();
  });

  it("another subject's judgment does not leak", () => {
    const s = applyJudgmentEvents(EMPTY_JUDGMENTS, [decided(J1, S1)]);
    expect(activeFor(s, 'message', S2)).toBeNull();
    expect(activeFor(s, 'task', S1)).toBeNull();
    const t = applyJudgmentEvents(s, [dismissed(J2, S2)]);
    expect(activeFor(t, 'message', S1)).not.toBeNull();
  });

  it('below-threshold or non-warning rows never appear', () => {
    const s = applyJudgmentEvents(EMPTY_JUDGMENTS, [
      decided(J1, S1, { p: 0.94 }),
      decided(J2, S2, { label: 'no_conflict', refs: [] }),
    ]);
    expect(activeFor(s, 'message', S1)).toBeNull();
    expect(activeFor(s, 'message', S2)).toBeNull();
  });

  it('a decision chip appears for label decision only', () => {
    const s = applyJudgmentEvents(EMPTY_JUDGMENTS, [
      decided(J1, S1, { op: 'decision_chip', label: 'decision', refs: [] }),
    ]);
    expect(activeFor(s, 'message', S1)?.op).toBe('decision_chip');
  });

  it('ignores malformed payloads', () => {
    const s = applyJudgmentEvents(EMPTY_JUDGMENTS, [ev('judgment.decided', { judgmentId: 'x' })]);
    expect(s.active.size).toBe(0);
  });
});
