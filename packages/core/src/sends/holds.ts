import type { Db, Tx } from '@koinos/db';
import { placeStaleHolds } from './holds/stale.js';

export { insertEditorialHold, insertSourceHold } from './holds/place.js';
export { placeClearanceHolds } from './holds/clearance.js';

/** Number of active holds on an action. A committed hold blocks the claim (INV-13). */
export async function activeHoldCount(db: Db | Tx, actionId: string): Promise<number> {
  const row = await db
    .selectFrom('hold')
    .select((eb) => eb.fn.countAll<string>().as('n'))
    .where('action_id', '=', actionId)
    .where('state', '=', 'active')
    .executeTakeFirstOrThrow();
  return Number(row.n);
}

/**
 * Places stale holds (S9) and clearance holds (S10) from the revision's effective sources on
 * propose and on save (05 Hold), and clears stale holds the revision no longer carries.
 */
export function placeSourceHolds(
  tx: Tx,
  action: { id: string; workspaceId: string },
  revision: { id: string; basedOn: readonly string[]; cites: readonly string[] },
): Promise<void> {
  return placeStaleHolds(tx, action, revision);
}
