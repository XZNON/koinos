import type { Item, Section } from '../types.js';

/** Section 2: the run frame: trigger or task, acting-for person, read-only flag, tool grant, usage rules. */
export const frameSection: Section = {
  name: 'frame',
  title: 'Run frame',
  pinned: true,
  build: ({ trigger, task, actingFor, readOnly, toolGrant }) => {
    const rules: Item = {
      text: [
        `You are ${task ? 'working for' : 'answering'} ${actingFor.displayName}.`,
        readOnly ? 'This run is read-only: you may read and reply, nothing else.' : '',
        `Tools you may use: ${toolGrant.join(', ') || 'none'}.`,
        task
          ? 'Do the task below, then use the koinos report tool exactly once with your result.'
          : 'Use the koinos get tool to read more; use the koinos reply tool exactly once to answer.',
        'Never say you did something you did not do. Say so when a source is missing.',
      ]
        .filter(Boolean)
        .join('\n'),
    };
    const items: Item[] = [rules];
    if (task) {
      items.push({
        src: { kind: 'task', id: task.id, revision: 1 },
        readers: task.readers,
        releaseCoversAudience: task.releaseCoversAudience ?? false,
        text: [
          `Task (${task.kind}): ${task.title}`,
          `Brief: ${task.brief}`,
          `Expected result: ${task.expectedResult}`,
          `Completion criteria: ${task.completionRequires.join(', ')}`,
        ].join('\n'),
        untrusted: true,
      });
    }
    if (trigger) {
      items.push({
        src: { kind: 'message', id: trigger.id, revision: 1 },
        readers: trigger.readers,
        releaseCoversAudience: trigger.releaseCoversAudience ?? false,
        text: `${trigger.authorName} wrote: ${trigger.body}`,
        untrusted: true,
      });
    }
    return items;
  },
};
