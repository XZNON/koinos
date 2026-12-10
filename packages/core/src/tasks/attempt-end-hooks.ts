import type { Tx } from '@koinos/db';

/** What an attempt-end hook sees (11 shared-file rules: append-only registry; S7 and S8 add hooks). */
export interface AttemptEndEvent {
  workspaceId: string;
  taskId: string;
  attemptNo: number;
  outcome: 'completed' | 'failed' | 'stopped' | 'fenced' | 'released' | 'cancelled';
}

export type AttemptEndHook = (tx: Tx, event: AttemptEndEvent) => Promise<void>;

/** Run in the transaction that ends the attempt, in order. Empty in S5. */
export const ATTEMPT_END_HOOKS: AttemptEndHook[] = [];
