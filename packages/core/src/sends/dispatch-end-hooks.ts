import type { ActionState } from '@koinos/contracts';
import type { Tx } from '@koinos/db';

/** An action left `dispatching` (S6b wires the callers; S8 registers `pending_checkpoint`). */
export interface DispatchEnd {
  workspaceId: string;
  actionId: string;
  roomId: string;
  taskId: string | null;
  to: ActionState;
}

export type DispatchEndHook = (tx: Tx, end: DispatchEnd) => Promise<void>;

/** Append-only registry (11, shared-file rules). Hooks run in the transition's transaction. */
const HOOKS: DispatchEndHook[] = [];

/** Registers a hook; returns a function that removes it (tests). */
export function registerDispatchEndHook(hook: DispatchEndHook): () => void {
  HOOKS.push(hook);
  return () => {
    const at = HOOKS.indexOf(hook);
    if (at >= 0) HOOKS.splice(at, 1);
  };
}

export async function runDispatchEndHooks(tx: Tx, end: DispatchEnd): Promise<void> {
  for (const hook of HOOKS) await hook(tx, end);
}
