import type { Item, Section } from '../types.js';

/** Section 3: approved decision heads of the audience room, then house-scope ones (pinned). */
export const decisionsSection: Section = {
  name: 'decisions',
  title: 'Approved decisions',
  pinned: true,
  build: ({ decisions }) =>
    decisions.map((d): Item => ({
      src: { kind: 'decision_revision', id: d.revisionId, revision: d.revNo },
      readers: d.readers,
      releaseCoversAudience: d.releaseCoversAudience ?? false,
      text: d.rationale ? `${d.key}: ${d.value} (${d.rationale})` : `${d.key}: ${d.value}`,
    })),
};
