import type { HoldDto } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { holdRows, reasonReady } from './hold-rows.js';

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const viewer = (v: Partial<HoldDto['viewer']> = {}): HoldDto['viewer'] => ({
  canMarkReady: false,
  canBackupClear: false,
  canOverrideStale: false,
  canGrantClearance: false,
  ...v,
});
const hold = (over: Partial<HoldDto> = {}): HoldDto => ({
  id: id(1),
  actionId: id(2),
  kind: 'editorial',
  reason: 'check the numbers',
  state: 'active',
  placedBy: {
    id: id(3),
    kind: 'user',
    displayName: 'Ben',
    simulated: false,
    actsFor: null,
  },
  publicationId: null,
  publication: null,
  decisionRevision: null,
  clearMode: null,
  clearedBy: null,
  clearReason: null,
  createdAt: '2026-12-10T10:00:00.000Z',
  clearedAt: null,
  viewer: viewer(),
  ...over,
});

describe('holdRows', () => {
  it('an editorial hold reads "Paused by <placer> · <reason>"', () => {
    expect(holdRows([hold()])[0]?.text).toBe('Paused by Ben · check the numbers');
  });

  it('Mark ready only when the server says the viewer is the placer; backup clear is separate', () => {
    expect(holdRows([hold()])[0]?.buttons).toEqual([]);
    const placer = holdRows([hold({ viewer: viewer({ canMarkReady: true }) })])[0];
    expect(placer?.buttons.map((b) => b.label)).toEqual(['Mark ready']);
    const backup = holdRows([hold({ viewer: viewer({ canBackupClear: true }) })])[0];
    expect(backup?.buttons).toEqual([
      { id: 'backup_clear', label: 'Clear as backup…', needsReason: true },
    ]);
  });

  it('a stale hold names the decision and its heads, with Override for override_stale only', () => {
    const stale = hold({
      kind: 'stale',
      reason: 'stale',
      decisionRevision: { id: id(5), decisionId: id(6), key: 'api-style', revNo: 1, headRevNo: 2 },
    });
    expect(holdRows([stale])[0]?.text).toBe('Stale: based on api-style v1, current v2');
    expect(holdRows([stale])[0]?.buttons).toEqual([]);
    const overrider = holdRows([{ ...stale, viewer: viewer({ canOverrideStale: true }) }])[0];
    expect(overrider?.buttons).toEqual([
      { id: 'override_stale', label: 'Override…', needsReason: true },
    ]);
  });

  it('clearance rows are text only, and cleared holds are not shown', () => {
    const clearance = hold({
      kind: 'clearance',
      reason: 'cites a private source',
      viewer: viewer({ canGrantClearance: true }),
    });
    expect(holdRows([clearance])[0]).toMatchObject({
      text: 'Needs clearance: cites a private source',
      buttons: [],
    });
    expect(holdRows([hold({ state: 'cleared' })])).toEqual([]);
  });

  it('the reason dialog submit is disabled until the reason is non-blank', () => {
    expect(reasonReady('')).toBe(false);
    expect(reasonReady('   ')).toBe(false);
    expect(reasonReady('Ben checked it')).toBe(true);
  });
});
