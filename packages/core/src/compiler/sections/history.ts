import type { HistoryMessage, Item, Section } from '../types.js';

const ANSWERED_SEPARATELY =
  '(This message has its own reply request for you. It is answered separately: do not answer it here.)';

function toItem(m: HistoryMessage): Item {
  return {
    src: { kind: 'message', id: m.id, revision: 1 },
    readers: m.readers,
    releaseCoversAudience: m.releaseCoversAudience ?? false,
    ...(m.answeredSeparately ? { label: ANSWERED_SEPARATELY } : {}),
    text:
      m.authorKind === 'user' ? `${m.authorName}: ${m.body}` : `[agent ${m.authorName}]: ${m.body}`,
    // Agent text was model output, which may echo person text: it is data too.
    untrusted: true,
  };
}

/**
 * Section 7: room history. A reply run (it has a trigger) gets the trigger's thread, then the room
 * messages before and after the question; an attempt or other run without a trigger keeps one list.
 * Each list is oldest first and the compiler drops its oldest items to fit the budget; the thread claims
 * budget first, then the messages after the question, then those before it.
 */
export const threadSection: Section = {
  name: 'history',
  title: 'Thread of this question',
  pinned: false,
  budgetRank: 5.0,
  build: ({ trigger, thread }) => (trigger ? (thread ?? []).map(toItem) : []),
};

export const historySection: Section = {
  name: 'history',
  title: 'Recent messages',
  pinned: false,
  budgetRank: 5.2,
  build: ({ trigger, history }) => (trigger ? [] : history.map(toItem)),
};

export const beforeSection: Section = {
  name: 'history',
  title: 'Before this question',
  pinned: false,
  budgetRank: 5.2,
  build: ({ trigger, history }) => (trigger ? history.map(toItem) : []),
};

export const afterSection: Section = {
  name: 'history',
  title: 'After this question',
  pinned: false,
  budgetRank: 5.1,
  build: ({ trigger, historyAfter }) => (trigger ? (historyAfter ?? []).map(toItem) : []),
};
