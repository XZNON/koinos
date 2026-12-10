import { describe, expect, it } from 'vitest';
import { judgmentDigest } from '../digest.js';
import { conflictWarning } from './conflict-warning.js';
import { decisionChip } from './decision-chip.js';

const cand = (n: number) => ({
  decisionId: `d${n}`,
  revisionId: `r${n}`,
  key: `k${n}`,
  revNo: 2,
  value: `value ${n}`,
});
const input = { text: 'subject', candidates: [cand(0), cand(1)] };

describe('conflict_warning', () => {
  it('DN-8 p 0.94 is not shown and p 0.95 is shown', () => {
    const low = conflictWarning.decide(input, [
      { id: 'c0', label: 'conflicts', p: 0.94 },
      { id: 'c1', label: 'unrelated', p: 0.99 },
    ]);
    expect(low).toMatchObject({ state: 'decided', shown: false, label: 'no_conflict', refs: [] });
    const high = conflictWarning.decide(input, [
      { id: 'c0', label: 'conflicts', p: 0.95 },
      { id: 'c1', label: 'unrelated', p: 0.99 },
    ]);
    expect(high).toMatchObject({ state: 'decided', shown: true, label: 'conflicts' });
  });

  it('several conflicts: every ref with p >= 0.95', () => {
    const v = conflictWarning.decide(input, [
      { id: 'c0', label: 'conflicts', p: 0.99 },
      { id: 'c1', label: 'conflicts', p: 0.97 },
    ]);
    expect(v.refs.map((c) => c.key)).toEqual(['k0', 'k1']);
  });

  it('null or unknown answers abstain', () => {
    expect(
      conflictWarning.decide(input, [
        { id: 'c0', label: null, p: null },
        { id: 'c1', label: 'bogus', p: 0.99 },
      ]),
    ).toMatchObject({ state: 'abstained', shown: false, refs: [] });
    expect(conflictWarning.decide(input, [])).toMatchObject({ state: 'abstained' });
  });

  it('asks one question per candidate with the three options', () => {
    const q = conflictWarning.questions(input);
    expect(q.map((x) => x.id)).toEqual(['c0', 'c1']);
    expect(q[0]?.options).toEqual(['conflicts', 'consistent', 'unrelated']);
  });
});

describe('decision_chip', () => {
  it('DN-8 p 0.94 is not shown and p 0.95 is shown', () => {
    expect(
      decisionChip.decide({ text: 't' }, [{ id: 'chip', label: 'decision', p: 0.94 }]),
    ).toMatchObject({
      state: 'decided',
      shown: false,
    });
    expect(
      decisionChip.decide({ text: 't' }, [{ id: 'chip', label: 'decision', p: 0.95 }]),
    ).toMatchObject({
      shown: true,
    });
    expect(
      decisionChip.decide({ text: 't' }, [{ id: 'chip', label: 'not_decision', p: 0.99 }]).shown,
    ).toBe(false);
  });

  it('a missing or null answer abstains', () => {
    expect(decisionChip.decide({ text: 't' }, [{ id: 'chip', label: null, p: null }]).state).toBe(
      'abstained',
    );
  });
});

describe('judgmentDigest', () => {
  const base = {
    workspaceId: 'w',
    op: 'conflict_warning',
    opVersion: 1,
    subjectKind: 'task',
    subjectId: 's1',
    input: { text: 'same' },
  };
  it('the same text in two subjects gets two digests; the same subject and input the same digest', () => {
    expect(judgmentDigest(base).equals(judgmentDigest({ ...base }))).toBe(true);
    expect(judgmentDigest(base).equals(judgmentDigest({ ...base, subjectId: 's2' }))).toBe(false);
  });
  it('a changed op_version is a new digest', () => {
    expect(judgmentDigest(base).equals(judgmentDigest({ ...base, opVersion: 2 }))).toBe(false);
  });
});
