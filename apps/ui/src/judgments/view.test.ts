import { describe, expect, it } from 'vitest';
import { advisoryLines, canSeeRecordChip, CHIP_TEXT } from './view.js';

describe('judgment view (S12b)', () => {
  it('the note names the decision and carries Advisory', () => {
    expect(
      advisoryLines([{ decisionId: 'd', decisionRevisionId: 'r', key: 'retry-rule', revNo: 2 }]),
    ).toEqual(['Advisory · May conflict with retry-rule v2']);
  });

  it('one line per ref, each labelled Advisory', () => {
    const lines = advisoryLines([
      { decisionId: 'd', decisionRevisionId: 'r', key: 'a', revNo: 1 },
      { decisionId: 'e', decisionRevisionId: 's', key: 'b', revNo: 3 },
    ]);
    expect(lines).toHaveLength(2);
    for (const l of lines) expect(l.startsWith('Advisory')).toBe(true);
    expect(CHIP_TEXT).toContain('Advisory');
  });

  it('the chip shows for the author and for decision_authority, not for others', () => {
    expect(canSeeRecordChip({ authorId: 'a', viewerId: 'a', roles: [] })).toBe(true);
    expect(canSeeRecordChip({ authorId: 'a', viewerId: 'b', roles: ['decision_authority'] })).toBe(
      true,
    );
    expect(canSeeRecordChip({ authorId: 'a', viewerId: 'b', roles: ['editor'] })).toBe(false);
    expect(canSeeRecordChip({ authorId: 'a', viewerId: '', roles: [] })).toBe(false);
  });
});
