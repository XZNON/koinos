import type { MessageDto, PrincipalRef } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { releaseLabel } from './release-label.js';

const owner: PrincipalRef = {
  id: 'p1',
  kind: 'user',
  displayName: 'Bea Backend',
  simulated: false,
  actsFor: null,
};
const release = (over: Partial<NonNullable<MessageDto['release']>> = {}) => ({
  publicationId: 'pub1',
  sourceRoomName: 'Backend',
  releasedBy: owner,
  state: 'released' as const,
  ...over,
});

describe('releaseLabel', () => {
  it('names the source room and the disclosure owner', () => {
    expect(releaseLabel(release())).toBe('Released from Backend by Bea Backend');
  });
  it('says only that the source updated, never what changed (Q-02)', () => {
    expect(releaseLabel(release({ state: 'source_updated' }))).toBe(
      'Source updated · re-release pending',
    );
  });
  it('is null for an ordinary message and for a state that is not shown', () => {
    expect(releaseLabel(null)).toBeNull();
    expect(releaseLabel(release({ state: 'withdrawn' }))).toBeNull();
  });
  it('omits the owner when it is unknown', () => {
    expect(releaseLabel(release({ releasedBy: null }))).toBe('Released from Backend');
  });
});
