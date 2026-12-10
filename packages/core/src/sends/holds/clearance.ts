import type { Tx } from '@koinos/db';

/**
 * Seam for S10: places clearance holds from the revision's effective publications (05 Hold).
 * S9 places none; S10 fills this using `insertSourceHold`.
 */
export function placeClearanceHolds(
  _tx: Tx,
  _action: { id: string; workspaceId: string },
  _revision: { id: string; cites: readonly string[] },
): Promise<void> {
  return Promise.resolve();
}
