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

  it('a clearance row names the source room; Grant clearance only when the server says so', () => {
    const clearance = hold({
      kind: 'clearance',
      reason: 'cites a private source',
      publicationId: id(7),
      publication: { id: id(7), sourceRoomId: id(8), sourceRoomName: 'Backend' },
    });
    expect(holdRows([clearance])[0]).toMatchObject({
      text: 'Guest clearance needed from Backend',
      buttons: [],
    });
    const owner = holdRows([{ ...clearance, viewer: viewer({ canGrantClearance: true }) }])[0];
    expect(owner?.buttons).toEqual([
      { id: 'grant_clearance', label: 'Grant clearance', needsReason: false },
    ]);
  });

  it('a clearance row without a readable source room falls back to the hold reason', () => {
    expect(holdRows([hold({ kind: 'clearance', reason: 'needs clearance' })])[0]?.text).toBe(
      'Guest clearance needed: needs clearance',
    );
  });

  it('cleared holds are not shown', () => {
    expect(holdRows([hold({ state: 'cleared' })])).toEqual([]);
  });

  it('the reason dialog submit is disabled until the reason is non-blank', () => {
    expect(reasonReady('')).toBe(false);
    expect(reasonReady('   ')).toBe(false);
    expect(reasonReady('Ben checked it')).toBe(true);
  });
});
