import type { Item, Section } from '../types.js';
import { taskItem } from './task-text.js';

/**
 * Section 4: task state of an attempt run (08 §2). It pins the attempt's last checkpoint with how the
 * previous attempt ended and a restart's direction (05 `recovering → restart`, 07 `direct_task`), and,
 * for a run woken by a person's reply (R3), the question the task waited on and the answer, so the
 * answer survives however many newer messages the room has (ruling 11 on #35). Its parent brief and the status and result of dependencies and children come first (capped, droppable as a whole before the run fails). Every item is a manifest
 * source and passes I-1 like any other.
 */
export const taskStateSection: Section = {
  name: 'task-state',
  title: 'Task state',
  pinned: true,
  build: ({ inputExchange, checkpoint, task, related }) => {
    const items: Item[] = [];
    if (related?.parent) items.push(taskItem(related.parent, 'Parent task. '));
    for (const d of related?.dependencies ?? []) items.push(taskItem(d, 'Dependency. '));
    for (const c of related?.children ?? []) items.push(taskItem(c, 'Child task. '));
    if (checkpoint && task) {
      items.push({
        // Revision 1 of the task is the frame; the checkpoint of attempt n is revision n + 1.
        src: { kind: 'task', id: task.id, revision: checkpoint.attemptNo + 1 },
        readers: checkpoint.readers,
        text: `Checkpoint (attempt ${checkpoint.attemptNo}):\n${checkpoint.lines.join('\n')}`,
        untrusted: true,
      });
    }
    if (!inputExchange) return items;
    const item = (label: string, m: typeof inputExchange.question): Item => ({
      src: { kind: 'message', id: m.id, revision: 1 },
      readers: m.readers,
      releaseCoversAudience: m.releaseCoversAudience ?? false,
      text: `${label} (${m.authorName}): ${m.body}`,
      untrusted: true,
    });
    return [
      ...items,
      item('You asked', inputExchange.question),
      item('The answer', inputExchange.answer),
    ];
  },
};
