import type { Item, Section } from '../types.js';

/**
 * Section 5: released answers addressed to the audience room, newest first (unpinned: the budget
 * drops the oldest). Each is a release record covering the audience, so it passes I-1 although its
 * source room is private (INV-05); the loader offers only `released` rows.
 */
export const publicationsSection: Section = {
  name: 'publications',
  title: 'Released answers',
  pinned: false,
  newestFirst: true,
  build: ({ publications }) =>
    (publications ?? []).map((p): Item => ({
      src: { kind: 'publication', id: p.id, revision: 1 },
      readers: p.readers,
      releaseCoversAudience: p.releaseCoversAudience ?? true,
      text: `Released from ${p.sourceRoomName}: ${p.body}`,
      untrusted: true,
    })),
};
