import type { RoomRole } from '@koinos/contracts';
import type { Tx } from '@koinos/db';

/** A principal lost access to rooms, or roles in them, inside the caller's transaction. */
export interface AccessLossEvent {
  workspaceId: string;
  principalId: string;
  roomIds: string[];
  lostRoles: RoomRole[];
}

export type AccessLossHook = (tx: Tx, event: AccessLossEvent) => Promise<void>;

/**
 * Append-only registry (11, shared-file rules). S6 registers the approval retirement
 * (`grant_revoked`) here. Hooks run inside the membership or grant transaction, so a hook that
 * throws rolls back the change and its event (INV-23).
 */
const ACCESS_LOSS_HOOKS: AccessLossHook[] = [];

/** Registers a hook; returns a function that removes it (tests). */
export function registerAccessLossHook(hook: AccessLossHook): () => void {
  ACCESS_LOSS_HOOKS.push(hook);
  return () => {
    const at = ACCESS_LOSS_HOOKS.indexOf(hook);
    if (at >= 0) ACCESS_LOSS_HOOKS.splice(at, 1);
  };
}

export async function runAccessLossHooks(tx: Tx, event: AccessLossEvent): Promise<void> {
  for (const hook of ACCESS_LOSS_HOOKS) await hook(tx, event);
}
