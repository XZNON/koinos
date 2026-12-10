import { conflictWarning } from './conflict-warning.js';
import { decisionChip } from './decision-chip.js';

/** The registry of ops (08 §6). */
export const OPS = { conflict_warning: conflictWarning, decision_chip: decisionChip } as const;
export { conflictWarning, decisionChip };
export type { ConflictInput } from './conflict-warning.js';
export type { ChipInput } from './decision-chip.js';
