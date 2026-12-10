import { describe, expect, it } from 'vitest';
import { staleBadgeLines } from './stale-badge.js';

describe('staleBadgeLines', () => {
  it('names the key, the cited revision and the current head', () => {
    expect(
      staleBadgeLines([
        {
          decisionId: '00000000-0000-4000-8000-000000000001',
          key: 'api-style',
          revNo: 1,
          headRevNo: 2,
        },
      ]),
    ).toEqual(['Based on api-style v1 · current v2']);
  });

  it('shows nothing when every cited revision is the head', () => {
    expect(staleBadgeLines([])).toEqual([]);
  });
});
