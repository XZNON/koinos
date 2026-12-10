import { describe, expect, it } from 'vitest';
import { assertApprovable, assertProposed } from '../../decisions/rules.js';
import { clearVerdict, hasReason, type ClearFacts } from './rules.js';
import { staleHoldPlan } from './stale.js';

const base: ClearFacts = {
  kind: 'editorial',
  active: true,
  actionProposed: true,
  mode: 'mark_ready',
  roles: ['editor'],
  isPlacer: true,
  reason: '',
};

describe('INV-14 the clear matrix', () => {
  it.each([
    ['placer with editor marks ready', base, 'ok'],
    ['placer who lost editor', { ...base, roles: [] }, 'forbidden'],
    ['another editor', { ...base, isPlacer: false }, 'forbidden'],
    [
      'backup reviewer with a reason',
      {
        ...base,
        mode: 'backup_clear',
        roles: ['backup_reviewer'],
        isPlacer: false,
        reason: 'away',
      },
      'ok',
    ],
    [
      'backup reviewer, blank reason',
      { ...base, mode: 'backup_clear', roles: ['backup_reviewer'], reason: '  ' },
      'reason_required',
    ],
    [
      'backup clear of a stale hold',
      { ...base, kind: 'stale', mode: 'backup_clear', roles: ['backup_reviewer'], reason: 'x' },
      'conflict',
    ],
    [
      'override on a stale hold',
      { ...base, kind: 'stale', mode: 'stale_override', roles: ['override_stale'], reason: 'x' },
      'ok',
    ],
    [
      'override without the role',
      { ...base, kind: 'stale', mode: 'stale_override', roles: ['editor'], reason: 'x' },
      'forbidden',
    ],
    [
      'override on a clearance hold',
      {
        ...base,
        kind: 'clearance',
        mode: 'stale_override',
        roles: ['override_stale'],
        reason: 'x',
      },
      'conflict',
    ],
    ['a cleared hold', { ...base, active: false }, 'conflict'],
    ['a claimed action', { ...base, actionProposed: false }, 'conflict'],
  ] as [string, ClearFacts, string][])('%s -> %s', (_n, facts, verdict) => {
    expect(clearVerdict(facts)).toBe(verdict);
  });

  it('whitespace is an empty reason', () => {
    expect(hasReason('  \n ')).toBe(false);
    expect(hasReason(' ok ')).toBe(true);
  });
});

describe('INV-14 staleHoldPlan', () => {
  const status = new Map([
    ['v1', 'superseded'],
    ['v2', 'approved'],
  ]);
  it('a carried v1 with v2 approved places a hold', () => {
    expect(staleHoldPlan(['v1'], status, new Map())).toEqual({ place: ['v1'], clear: [] });
  });
  it('declaring v2 clears the active hold on v1', () => {
    expect(staleHoldPlan(['v2'], status, new Map([['h1', 'v1']]))).toEqual({
      place: [],
      clear: ['h1'],
    });
  });
  it('an existing active hold is not placed twice, an overridden one is not re-placed', () => {
    expect(staleHoldPlan(['v1'], status, new Map([['h1', 'v1']])).place).toEqual([]);
    expect(staleHoldPlan(['v1'], status, new Map(), new Set(['v1'])).place).toEqual([]);
  });
});

describe('INV-25 decision rules', () => {
  it('only a proposed revision moves', () => {
    expect(() => assertProposed('proposed')).not.toThrow();
    for (const s of ['approved', 'superseded', 'rejected', 'withdrawn'] as const) {
      expect(() => assertProposed(s)).toThrow();
    }
  });
  it('approve needs the expected head and the recorded base', () => {
    const ok = {
      expectedHeadRevNo: 1,
      headRevNo: 1,
      headRevisionId: 'a',
      supersedesRevisionId: 'a',
    };
    expect(() => assertApprovable(ok)).not.toThrow();
    expect(() => assertApprovable({ ...ok, expectedHeadRevNo: 0 })).toThrow(/changed/);
    expect(() => assertApprovable({ ...ok, supersedesRevisionId: 'z' })).toThrow(/older head/);
  });
});
