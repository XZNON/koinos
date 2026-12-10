import { registerAccessLossHook } from '../places/access-loss-hooks.js';
import { retireActiveApprovals } from './approvals.js';

let registered = false;

/**
 * Registers the approval retirement for a lost `publisher` role (05 Approval, `grant_revoked`).
 * The hook runs in the membership or grant transaction, so the retirement and the loss commit
 * together (INV-12, INV-23). Idempotent.
 */
export function registerSendsAccessLossHook(): void {
  if (registered) return;
  registered = true;
  registerAccessLossHook(async (tx, event) => {
    if (!event.lostRoles.includes('publisher')) return;
    // Attributed to the workspace's system principal; a workspace without one (fixtures) uses the principal who lost the role.
    const system =
      (
        await tx
          .selectFrom('principal')
          .select('id')
          .where('workspace_id', '=', event.workspaceId)
          .where('kind', '=', 'system')
          .executeTakeFirst()
      )?.id ?? event.principalId;
    await retireActiveApprovals(
      tx,
      { workspaceId: event.workspaceId, roomIds: event.roomIds, publisherId: event.principalId },
      'grant_revoked',
      { actorPrincipalId: system, realPrincipalId: system },
    );
  });
}

registerSendsAccessLossHook();
