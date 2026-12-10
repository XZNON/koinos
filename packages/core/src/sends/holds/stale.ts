import type { Tx } from '@koinos/db';
import { sql } from 'kysely';
import { systemPrincipalId } from '../../authz/roles.js';
import { appendEvent } from '../../feed/append.js';
import { placeClearanceHolds } from './clearance.js';
import { insertSourceHold } from './place.js';

export interface StaleHoldPlan {
  /** Revisions to place a stale hold for. */
  place: string[];
  /** Active stale holds to clear (`revision_updated`). */
  clear: string[];
}

/**
 * Pure plan for one action revision (INV-14): a stale hold for every `basedOn` revision that is not
 * the approved head and was not overridden for this action (ruling 5); an active stale hold whose
 * revision is no longer in `basedOn` is cleared. `active` maps hold ID to its revision.
 */
export function staleHoldPlan(
  basedOn: readonly string[],
  statusById: ReadonlyMap<string, string>,
  active: ReadonlyMap<string, string>,
  overridden: ReadonlySet<string> = new Set(),
): StaleHoldPlan {
  const activeRevisions = new Set(active.values());
  return {
    place: basedOn.filter(
      (id) => statusById.get(id) !== 'approved' && !overridden.has(id) && !activeRevisions.has(id),
    ),
    clear: [...active].filter(([, rev]) => !basedOn.includes(rev)).map(([holdId]) => holdId),
  };
}

/**
 * Places and clears the action's stale holds for a revision (D04, 08 §7). It first takes
 * `decision FOR SHARE` over the revision's `basedOn`, so a concurrent approval either commits
 * before this read (and the hold is placed) or waits until this transaction ends and then marks
 * the revision itself. Clearance holds follow through the S10 seam.
 */
export async function placeStaleHolds(
  tx: Tx,
  action: { id: string; workspaceId: string },
  revision: { id: string; basedOn: readonly string[]; cites: readonly string[] },
): Promise<void> {
  if (revision.basedOn.length > 0) {
    await sql`SELECT id FROM decision WHERE id IN (SELECT decision_id FROM decision_revision WHERE id = ANY(${[...revision.basedOn]}::uuid[])) ORDER BY id FOR SHARE`.execute(
      tx,
    );
  }
  const rows = revision.basedOn.length
    ? await tx
        .selectFrom('decision_revision as r')
        .innerJoin('decision as d', 'd.id', 'r.decision_id')
        .select(['r.id', 'r.status', 'r.rev_no', 'd.key', 'd.head_rev_no'])
        .where('r.id', 'in', [...revision.basedOn])
        .execute()
    : [];
  const holds = await tx
    .selectFrom('hold')
    .select(['id', 'state', 'clear_mode', 'decision_revision_id'])
    .where('action_id', '=', action.id)
    .where('kind', '=', 'stale')
    .execute();
  const active = new Map(
    holds
      .filter((h) => h.state === 'active' && h.decision_revision_id)
      .map((h) => [h.id, h.decision_revision_id as string]),
  );
  const overridden = new Set(
    holds
      .filter((h) => h.clear_mode === 'stale_override' && h.decision_revision_id)
      .map((h) => h.decision_revision_id as string),
  );
  const plan = staleHoldPlan(
    revision.basedOn,
    new Map(rows.map((r) => [r.id, r.status])),
    active,
    overridden,
  );
  if (plan.place.length === 0 && plan.clear.length === 0) {
    await placeClearanceHolds(tx, action, revision);
    return;
  }
  const system = await systemPrincipalId(tx, action.workspaceId);
  const by = { actorPrincipalId: system, realPrincipalId: system };
  for (const revisionId of plan.place) {
    const r = rows.find((x) => x.id === revisionId);
    await insertSourceHold(tx, {
      workspaceId: action.workspaceId,
      actionId: action.id,
      reason: r
        ? `Based on ${r.key} v${r.rev_no}, current v${r.head_rev_no}`
        : 'Based on a decision that changed',
      placedBy: system,
      decisionRevisionId: revisionId,
      by,
    });
  }
  if (plan.clear.length > 0) {
    const row = await tx
      .selectFrom('action')
      .select('room_id')
      .where('id', '=', action.id)
      .executeTakeFirstOrThrow();
    const cleared = await tx
      .updateTable('hold')
      .set({
        state: 'cleared',
        clear_mode: 'revision_updated',
        cleared_by: system,
        cleared_at: sql`now()`,
      })
      .where('id', 'in', plan.clear)
      .where('state', '=', 'active')
      .returning('id')
      .execute();
    for (const h of cleared) {
      await appendEvent(tx, {
        workspaceId: action.workspaceId,
        roomId: row.room_id,
        kind: 'hold.cleared',
        subjectKind: 'hold',
        subjectId: h.id,
        actorPrincipalId: system,
        realPrincipalId: system,
        payload: { actionId: action.id, mode: 'revision_updated' },
      });
    }
  }
  await placeClearanceHolds(tx, action, revision);
}
