import type { PublicationDto } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { emptyLine, releaseRows } from './panel-state.js';

const pub = (over: Partial<PublicationDto> = {}): PublicationDto => ({
  id: 'pub1',
  sourceRoom: { id: 'r1', name: 'Backend' },
  audienceRoom: { id: 'r2', name: 'Frontend' },
  taskId: null,
  body: 'Use REST.',
  citedDecisionRevisions: [{ id: 'd1', key: 'api-style', revNo: 1, headRevNo: 1 }],
  allowExternal: false,
  state: 'pending',
  releasedBy: null,
  releasedAt: null,
  supersededBy: null,
  createdAt: '2026-12-10T10:00:00.000Z',
  sourceChanged: false,
  viewer: { canRelease: false, canReject: false, canWithdraw: false },
  ...over,
});

describe('releaseRows', () => {
  it('shows the exact text, audience room and cited keys', () => {
    const [row] = releaseRows([pub()]);
    expect(row).toMatchObject({
      body: 'Use REST.',
      audienceRoom: 'Frontend',
      citedKeys: ['api-style v1'],
      status: 'Pending release',
    });
  });
  it('buttons come only from the viewer flags', () => {
    expect(releaseRows([pub()])[0]?.buttons).toEqual([]);
    const owner = pub({ viewer: { canRelease: true, canReject: true, canWithdraw: false } });
    expect(releaseRows([owner])[0]?.buttons).toEqual(['release', 'reject']);
    const released = pub({
      state: 'released',
      viewer: { canRelease: false, canReject: false, canWithdraw: true },
    });
    expect(releaseRows([released])[0]?.buttons).toEqual(['withdraw']);
  });
  it('release sends the exact pending body, untrimmed', () => {
    const body = '  Use REST.\n\nSecond line  ';
    const row = releaseRows([
      pub({ body, viewer: { canRelease: true, canReject: true, canWithdraw: false } }),
    ])[0];
    expect(row?.releaseBody).toBe(body);
  });
  it('a pending answer whose source changed reads "Source changed since this answer"', () => {
    const row = releaseRows([pub({ sourceChanged: true })])[0];
    expect(row?.status).toBe('Source changed since this answer');
  });
  it('labels released and source_updated rows', () => {
    expect(releaseRows([pub({ state: 'released' })])[0]?.status).toBe('Released');
    expect(releaseRows([pub({ state: 'source_updated' })])[0]?.status).toBe(
      'Source updated · re-release pending',
    );
  });
  it('drops states that are history only', () => {
    expect(
      releaseRows([pub({ state: 'superseded' }), pub({ state: 'withdrawn' })]).map((r) => r.id),
    ).toEqual([]);
  });
});

describe('emptyLine', () => {
  it('names the room whose disclosure owner releases answers', () => {
    expect(emptyLine('Backend')).toBe("Only Backend's disclosure owner releases answers");
  });
});
