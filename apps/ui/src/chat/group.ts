import { dayKey } from './day.js';

/** Messages by the same author closer than this, with nothing between, share one header. */
export const GROUP_WINDOW_MS = 5 * 60_000;

export interface GroupEntry {
  authorId: string;
  createdAt: string;
  /** Something follows the message in the flow: reply chips or attached answers. */
  interrupted: boolean;
  /** The message carries a label of its own (read-only, release) that needs its header. */
  labelled: boolean;
  /** The author carries a label (Agent, External, Simulated): its header is never dropped. */
  authorLabelled: boolean;
}

/**
 * Whether `current` continues the group of `previous` (10 §3): same author, same local day,
 * less than 5 minutes later, with no chips or answers under the previous message and no label on
 * this one. The first message of a list and every answer in a thread keep their header.
 */
export function continuesGroup(previous: GroupEntry | null, current: GroupEntry): boolean {
  if (previous === null || previous.interrupted || current.labelled || current.authorLabelled)
    return false;
  if (previous.authorId !== current.authorId) return false;
  const gap = Date.parse(current.createdAt) - Date.parse(previous.createdAt);
  if (!Number.isFinite(gap) || gap < 0 || gap >= GROUP_WINDOW_MS) return false;
  return dayKey(previous.createdAt) === dayKey(current.createdAt);
}
