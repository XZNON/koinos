import type { Item, Section } from '../types.js';

/**
 * Section 4: task state of an attempt run. For a run woken by a person's reply (R3) it pins the
 * question the task waited on and the answer, so the answer survives however many newer messages
 * the room has (ruling 11 on #35). Both are message sources and pass I-1 like any other.
 */
export const taskStateSection: Section = {
  name: 'task-state',
  title: 'Task state',
  pinned: true,
  build: ({ inputExchange }) => {
    if (!inputExchange) return [];
    const item = (label: string, m: typeof inputExchange.question): Item => ({
      src: { kind: 'message', id: m.id, revision: 1 },
      readers: m.readers,
      releaseCoversAudience: m.releaseCoversAudience ?? false,
      text: `${label} (${m.authorName}): ${m.body}`,
      untrusted: true,
    });
    return [item('You asked', inputExchange.question), item('The answer', inputExchange.answer)];
  },
};
