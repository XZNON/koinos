import type { Section } from '../types.js';
import { taskItem } from './task-text.js';

/**
 * Section 4b: finished and running `work`/`verify` tasks of the audience room, most recently changed
 * first (reply runs). Unpinned: the budget drops the oldest, and it claims after the thread. `ask`
 * tasks never appear: their answers reach a room only as releases (INV-08).
 */
export const roomTasksSection: Section = {
  name: 'room-tasks',
  title: 'Tasks in this room',
  pinned: false,
  newestFirst: true,
  budgetRank: 5.05,
  build: ({ roomTasks }) => (roomTasks ?? []).map((t) => taskItem(t)),
};
