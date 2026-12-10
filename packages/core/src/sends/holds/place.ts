import type { HoldKind } from '@koinos/contracts';
import type { Tx } from '@koinos/db';
import { roomRoleHolders } from '../../authz/roles.js';
import { appendEvent } from '../../feed/append.js';
import { writeNotification } from '../../notifications/write.js';
import { retireActiveApprovals } from '../approvals.js';

export interface PlaceBy {
  /** Who the placing and the retirement events are attributed to. */
  actorPrincipalId: string;
  realPrincipalId: string;
}

export interface PlaceHoldInput {
  workspaceId: string;
  actionId: string;
  kind: HoldKind;
  reason: string;
  /** `placed_by`: the system principal for source holds, the editor for editorial ones. */
  placedBy: string;
  decisionRevisionId?: string;
  publicationId?: string;
  by: PlaceBy;
}

/**
 * Inserts one active hold in the caller's transaction (INV-13, INV-14). Locks the action
 * (`FOR UPDATE`) and re-checks `proposed`: a claimed action is never held. The partial unique
 * index makes placement idempotent (`ON CONFLICT DO NOTHING`). A new hold retires the action's
 * active approval (`hold_placed`), writes `hold.placed` and notifies the room's publishers (P1).
 * Returns the hold ID, or null when nothing was placed.
 */
export async function insertHold(tx: Tx, input: PlaceHoldInput): Promise<string | null> {
  const action = await tx
    .selectFrom('action')
    .select(['id', 'room_id', 'state'])
    .where('id', '=', input.actionId)
    .where('workspace_id', '=', input.workspaceId)
    .forUpdate()
    .executeTakeFirst();
  if (!action || action.state !== 'proposed') return null;
  const row = await tx
    .insertInto('hold')
    .values({
      workspace_id: input.workspaceId,
      action_id: input.actionId,
      kind: input.kind,
      reason: input.reason,
      placed_by: input.placedBy,
      decision_revision_id: input.decisionRevisionId ?? null,
      publication_id: input.publicationId ?? null,
    })
    .onConflict((oc) => oc.doNothing())
    .returning('id')
    .executeTakeFirst();
  if (!row) return null;
  await retireActiveApprovals(
    tx,
    { workspaceId: input.workspaceId, actionIds: [input.actionId] },
    'hold_placed',
    input.by,
  );
  await appendEvent(tx, {
    workspaceId: input.workspaceId,
    roomId: action.room_id,
    kind: 'hold.placed',
    subjectKind: 'hold',
    subjectId: row.id,
    actorPrincipalId: input.by.actorPrincipalId,
    realPrincipalId: input.by.realPrincipalId,
    payload: { actionId: input.actionId, kind: input.kind },
  });
  for (const publisher of await roomRoleHolders(
    tx,
    input.workspaceId,
    action.room_id,
    'publisher',
  )) {
    await writeNotification(tx, {
      workspaceId: input.workspaceId,
      principalId: publisher,
      priority: 1,
      kind: 'hold.placed',
      roomId: action.room_id,
      subjectKind: 'hold',
      subjectId: row.id,
      dedupeKey: `hold.placed:${row.id}`,
    });
  }
  return row.id;
}

/** A stale or clearance hold from the watcher, a save or a propose; placed by the system principal. */
export function insertSourceHold(
  tx: Tx,
  input: Omit<PlaceHoldInput, 'kind'> & { kind?: HoldKind },
): Promise<string | null> {
  return insertHold(tx, { ...input, kind: input.kind ?? 'stale' });
}

/** An editor's hold (D14). */
export function insertEditorialHold(
  tx: Tx,
  input: Omit<PlaceHoldInput, 'kind' | 'decisionRevisionId' | 'publicationId'>,
): Promise<string | null> {
  return insertHold(tx, { ...input, kind: 'editorial' });
}
