import type { Item, Section } from '../types.js';

/** Section 2: the run frame: trigger, acting-for person, read-only flag, tool grant, usage rules. */
export const frameSection: Section = {
  name: 'frame',
  title: 'Run frame',
  pinned: true,
  build: ({ trigger, actingFor, readOnly, toolGrant }) => {
    const rules: Item = {
      text: [
        `You are answering ${actingFor.displayName}.`,
        readOnly ? 'This run is read-only: you may read and reply, nothing else.' : '',
        `Tools you may use: ${toolGrant.join(', ') || 'none'}.`,
        'Use the koinos get tool to read more; use the koinos reply tool exactly once to answer.',
        'Never say you did something you did not do. Say so when a source is missing.',
      ]
        .filter(Boolean)
        .join('\n'),
    };
    const message: Item = {
      src: { kind: 'message', id: trigger.id, revision: 1 },
      readers: trigger.readers,
      releaseCoversAudience: trigger.releaseCoversAudience ?? false,
      text: `${trigger.authorName} wrote: ${trigger.body}`,
      untrusted: true,
    };
    return [rules, message];
  },
};
