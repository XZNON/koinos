import { withTx, type Db } from '@koinos/db';
import { getSystemPrincipalId } from '../places/workspaces.js';
import { nextState } from './rules.js';
import { closeHandoff, lockHandoff } from './shared.js';
import { setController } from './target.js';

export type ExpiryResult = 'expired' | 'noop';

/**
 * The `handoff.expiry` job (08 §8). State and time guards make it idempotent (INV-24): a second run,
 * a returned or revoked lease and a decided offer are no-ops. A lease that ends here hands control
 * back to the owner with `control_generation + 1`; holds and approvals are untouched (INV-15).
 */
export function expireHandoff(
  db: Db,
  handoffId: string,
  which: 'offer' | 'lease',
): Promise<ExpiryResult> {
  return withTx(db, async (tx) => {
    const seen = await tx
      .selectFrom('handoff')
      .selectAll()
      .where('id', '=', handoffId)
      .executeTakeFirst();
    if (!seen) return 'noop';
    const { handoff, target } = await lockHandoff(tx, seen);
    const to = nextState(
      which === 'offer' ? 'expire_offer' : 'expire_lease',
      handoff.kind as 'lease' | 'transfer',
      handoff.state as never,
    );
    const due = which === 'offer' ? handoff.offer_expires_at : handoff.lease_expires_at;
    if (!to || !due || due.getTime() > Date.now()) return 'noop';
    // Attributed to the workspace's system principal; a workspace without one (fixtures) uses the grantor.
    const system = await getSystemPrincipalId(tx, handoff.workspace_id).catch(
      () => handoff.from_principal_id,
    );
    await closeHandoff(tx, handoff, target, to, {
      actorPrincipalId: system,
      realPrincipalId: system,
    });
    if (which === 'lease') await setController(tx, target, null);
    return 'expired';
  });
}
