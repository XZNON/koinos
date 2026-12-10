import type { Db, Tx } from '@koinos/db';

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
 * Seam for S9 and S10: places clearance and stale holds from the revision's effective sources on
 * propose and on save (05 Hold). S6a places none.
 */
export function placeSourceHolds(
  _tx: Tx,
  _action: { id: string; workspaceId: string },
  _revision: { id: string; basedOn: readonly string[]; cites: readonly string[] },
): Promise<void> {
  return Promise.resolve();
}
