import type { Item, Section } from '../types.js';

/** Section 7: recent room history, oldest first; the compiler drops the oldest items to fit the budget. */
export const historySection: Section = {
  name: 'history',
  title: 'Recent messages',
  pinned: false,
  build: ({ history }) =>
    history.map((m): Item => ({
      src: { kind: 'message', id: m.id, revision: 1 },
      readers: m.readers,
      releaseCoversAudience: m.releaseCoversAudience ?? false,
      text:
        m.authorKind === 'user'
          ? `${m.authorName}: ${m.body}`
          : `[agent ${m.authorName}]: ${m.body}`,
      // Agent text was model output, which may echo person text: it is data too.
      untrusted: true,
    })),
};
