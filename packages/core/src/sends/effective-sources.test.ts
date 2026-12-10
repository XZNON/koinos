import { describe, expect, it } from 'vitest';
import { bindingEquals } from './binding.js';
import {
  effectiveCitedPublicationIds,
  effectiveDecisionRevisionIds,
  type DecisionRevisionRef,
} from './effective-sources.js';

const ref = (id: string, decisionId: string, revNo: number): [string, DecisionRevisionRef] => [
  id,
  { id, decisionId, revNo },
];

describe('effectiveDecisionRevisionIds', () => {
  it('is declared ∪ manifest ∪ carried without duplicates', () => {
    const out = effectiveDecisionRevisionIds({
      declared: ['a'],
      manifest: ['b', 'a'],
      carried: ['c'],
      refs: new Map(),
    });
    expect(out).toEqual(['a', 'b', 'c']);
  });

  it('drops a carried revision when a newer revision of the same decision is in the set', () => {
    const out = effectiveDecisionRevisionIds({
      declared: [],
      manifest: ['d1r2'],
      carried: ['d1r1', 'd2r1'],
      refs: new Map([ref('d1r1', 'd1', 1), ref('d1r2', 'd1', 2), ref('d2r1', 'd2', 1)]),
    });
    expect(out).toEqual(['d1r2', 'd2r1']);
  });

  it('keeps a carried revision that is newer than the fresh one', () => {
    const out = effectiveDecisionRevisionIds({
      declared: ['d1r1'],
      manifest: [],
      carried: ['d1r2'],
      refs: new Map([ref('d1r1', 'd1', 1), ref('d1r2', 'd1', 2)]),
    });
    expect(out).toContain('d1r2');
  });

  it('an HTTP save has no manifest: declared ∪ carried', () => {
    expect(
      effectiveDecisionRevisionIds({
        declared: ['x'],
        manifest: [],
        carried: ['y'],
        refs: new Map(),
      }),
    ).toEqual(['x', 'y']);
  });
});

describe('effectiveCitedPublicationIds', () => {
  it('drops a publication superseded by another publication in the set', () => {
    const out = effectiveCitedPublicationIds({
      declared: ['p2'],
      manifest: [],
      carried: ['p1', 'p3'],
      supersededBy: new Map([['p1', 'p2']]),
    });
    expect(out).toEqual(['p2', 'p3']);
  });

  it('keeps a superseded publication whose successor is not in the set', () => {
    const out = effectiveCitedPublicationIds({
      declared: [],
      manifest: [],
      carried: ['p1'],
      supersededBy: new Map([['p1', 'p9']]),
    });
    expect(out).toEqual(['p1']);
  });
});

describe('bindingEquals', () => {
  const base = {
    artifactRevisionId: 'r1',
    target: { cloudId: 'c', issueKey: 'CKO-1' },
    audience: { issue: true },
  };
  it('ignores key order', () => {
    expect(bindingEquals(base, { ...base, target: { issueKey: 'CKO-1', cloudId: 'c' } })).toBe(
      true,
    );
  });
  it('is exact otherwise', () => {
    expect(bindingEquals(base, { ...base, artifactRevisionId: 'r2' })).toBe(false);
    expect(bindingEquals(base, { ...base, target: { cloudId: 'c', issueKey: 'CKO-2' } })).toBe(
      false,
    );
    expect(bindingEquals(base, { ...base, audience: { issue: false } })).toBe(false);
  });
});
