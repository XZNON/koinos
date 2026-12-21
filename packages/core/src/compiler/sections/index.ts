// Append-only registry (11, shared-file rules): each slice adds its section in 08 §2 order.
import type { Section } from '../types.js';
import { decisionsSection } from './decisions.js';
import { directionSection } from './direction.js';
import { frameSection } from './frame.js';
import { afterSection, beforeSection, historySection, threadSection } from './history.js';
import { publicationsSection } from './publications.js';
import { roomDraftsSection } from './room-drafts.js';
import { roomTasksSection } from './room-tasks.js';
import { taskStateSection } from './task-state.js';

export const SECTIONS: readonly Section[] = [
  directionSection,
  frameSection,
  decisionsSection,
  taskStateSection,
  publicationsSection,
  roomTasksSection,
  roomDraftsSection,
  threadSection,
  historySection,
  beforeSection,
  afterSection,
];
