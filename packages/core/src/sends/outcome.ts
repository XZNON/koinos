import type { ActionState, ProviderReceipt, SendOutcome } from '@koinos/contracts';
import { enqueue, withTx, type Db, type Tx } from '@koinos/db';
import { sql } from 'kysely';
import type { Actor } from '../authz/actor.js';
import { lockActionForWrite } from './locks.js';
import { appendEvent } from '../feed/append.js';
import { writeNotification } from '../notifications/write.js';
import { actionDto, type ActionRow } from './dto.js';
import { runDispatchEndHooks } from './dispatch-end-hooks.js';

/** First reconcile after `unknown` (09 §3.4); later ones follow `nextReconcileAt`. */
export const FIRST_RECONCILE_DELAY_MS = 30_000;
const RECONCILE_OFFSETS_MS = [30_000, 120_000, 600_000, 1_800_000, 7_200_000];
const SIX_HOURS_MS = 6 * 3_600_000;

export const reconcileDedupeKey = (actionId: string, n: number): string =>
  `action.reconcile:${actionId}:${n}`;

/** When reconcile job `n` is due: +30 s, +2 min, +10 min, +30 min, +2 h after `uncertainSince`, then 6-hourly. */
export function reconcileRunAt(n: number, uncertainSince: Date, now: Date): Date {
  const offset = RECONCILE_OFFSETS_MS[n];
  if (offset === undefined) return new Date(now.getTime() + SIX_HOURS_MS);
  return new Date(Math.max(now.getTime(), uncertainSince.getTime() + offset));
}

/** The actor of a transition nobody requested: the claimant, else the creator. */
const systemActor = (row: ActionRow): { actor: string; real: string } => {
  const id = row.claimed_by ?? row.created_by;
  return { actor: id, real: id };
};

export async function lockAction(tx: Tx, actionId: string): Promise<ActionRow | undefined> {
  return lockActionForWrite(tx, actionId);
}

async function stateEvent(tx: Tx, row: ActionRow, from: ActionState, to: ActionState) {
  const who = systemActor(row);
  await appendEvent(tx, {
    workspaceId: row.workspace_id,
    roomId: row.room_id,
    kind: 'action.state_changed',
    subjectKind: 'action',
    subjectId: row.id,
    actorPrincipalId: who.actor,
    realPrincipalId: who.real,
    payload: { actionId: row.id, from, to },
  });
}

/** Resolves the publisher's P0 once the action leaves `unknown` (05, 10 §4.6). */
export async function resolveUnknownNotification(tx: Tx, actionId: string): Promise<void> {
  await tx
    .updateTable('notification')
    .set({ state: 'resolved', resolved_at: sql`now()` })
    .where('subject_kind', '=', 'action')
    .where('subject_id', '=', actionId)
    .where('kind', '=', 'action.unknown')
    .where('state', '<>', 'resolved')
    .execute();
}

/** Marks `posted` with the receipt; P2 to the creator and the room's publishers (ruling 6). */
export async function postedTransition(
  tx: Tx,
  row: ActionRow,
  receipt: ProviderReceipt,
): Promise<ActionRow> {
  const posted = await tx
    .updateTable('action')
    .set({ state: 'posted', provider_receipt: JSON.stringify(receipt), version: sql`version + 1` })
    .where('id', '=', row.id)
    .returningAll()
    .executeTakeFirstOrThrow();
  await resolveUnknownNotification(tx, row.id);
  const publishers = await tx
    .selectFrom('room_member')
    .select('principal_id')
    .where('workspace_id', '=', row.workspace_id)
    .where('room_id', '=', row.room_id)
    .where('access', '=', 'direct')
    .where(sql<boolean>`'publisher' = any(roles)`)
    .execute();
  const recipients = new Set([row.created_by, ...publishers.map((p) => p.principal_id)]);
  for (const principalId of recipients) {
    await writeNotification(tx, {
      workspaceId: row.workspace_id,
      principalId,
      priority: 2,
      kind: 'action.posted',
      roomId: row.room_id,
      subjectKind: 'action',
      subjectId: row.id,
      dedupeKey: `action.posted:${row.id}`,
    });
  }
  await stateEvent(tx, row, row.state as ActionState, 'posted');
  return posted;
}

async function endDispatch(tx: Tx, row: ActionRow, to: ActionState): Promise<void> {
  // A later claim of the same action (after a pre-send failure) needs its own timeout job.
  await tx
    .deleteFrom('job')
    .where('dedupe_key', '=', `action.dispatch_timeout:${row.id}`)
    .where('state', '=', 'queued')
    .execute();
  await stateEvent(tx, row, 'dispatching', to);
  await runDispatchEndHooks(tx, {
    workspaceId: row.workspace_id,
    actionId: row.id,
    roomId: row.room_id,
    taskId: row.task_id,
    to,
  });
}

/**
 * Refreshes the claimant's stored confirm receipt (ruling 3, 06): a replay of the confirm key
 * returns the action's current state, not the claim-time `dispatching` body. Matches the
 * claimant's receipts whose stored body is this action in `dispatching` or `unknown`.
 */
export async function refreshConfirmReceipt(tx: Tx, row: ActionRow): Promise<void> {
  if (!row.claimed_by) return;
  const actor: Actor = {
    principalId: row.claimed_by,
    realPrincipalId: row.claimed_by,
    workspaceId: row.workspace_id,
    kind: 'user',
    isAdmin: false,
  };
  const dto = await actionDto(tx, actor, row);
  await tx
    .updateTable('command_receipt')
    .set({ result: JSON.stringify({ status: 200, body: dto }) })
    .where('principal_id', '=', row.claimed_by)
    .where(sql<boolean>`result->'body'->>'id' = ${row.id}`)
    .where(sql<boolean>`result->'body'->>'state' in ('dispatching', 'unknown')`)
    .execute();
}

export interface ApplyOutcomeInput {
  actionId: string;
  outcome: SendOutcome;
}

/**
 * Applies a connector's send outcome (C-3), guarded by `state = 'dispatching'`, in one transaction
 * with its notification, job, event and dispatch-end hooks (INV-23). After the action left
 * `dispatching` (timeout, sweep, or another path) the outcome is a late result: only `confirmed`
 * counts, and only as `unknown -> posted` (INV-17). Never sends anything (INV-16).
 */
export function applySendOutcome(db: Db, input: ApplyOutcomeInput): Promise<ActionRow> {
  return withTx(db, (tx) => applySendOutcomeTx(tx, input));
}

/** `applySendOutcome` inside the caller's transaction (race tests). */
export async function applySendOutcomeTx(tx: Tx, input: ApplyOutcomeInput): Promise<ActionRow> {
  const row = await lockAction(tx, input.actionId);
  if (!row) throw new Error('action vanished');
  let result = row;
  if (row.state !== 'dispatching') {
    if (input.outcome.kind === 'confirmed' && row.state === 'unknown') {
      result = await postedTransition(tx, row, input.outcome.receipt);
    } else if (input.outcome.kind === 'confirmed' && row.state === 'retried') {
      result = await tx
        .updateTable('action')
        .set({ provider_receipt: JSON.stringify(input.outcome.receipt) })
        .where('id', '=', row.id)
        .returningAll()
        .executeTakeFirstOrThrow();
    }
  } else {
    result = await leaveDispatching(tx, row, input.outcome);
  }
  await refreshConfirmReceipt(tx, result);
  return result;
}

async function leaveDispatching(tx: Tx, row: ActionRow, outcome: SendOutcome): Promise<ActionRow> {
  const base = (to: ActionState) =>
    tx
      .updateTable('action')
      .set({ version: sql`version + 1`, state: to })
      .where('id', '=', row.id);
  switch (outcome.kind) {
    case 'confirmed': {
      const posted = await postedTransition(tx, { ...row, state: 'dispatching' }, outcome.receipt);
      await endHooksOnly(tx, row, 'posted');
      return posted;
    }
    case 'rejected': {
      const failed = await base('failed').returningAll().executeTakeFirstOrThrow();
      await writeNotification(tx, {
        workspaceId: row.workspace_id,
        principalId: row.claimed_by ?? row.created_by,
        priority: 1,
        kind: 'action.failed',
        roomId: row.room_id,
        subjectKind: 'action',
        subjectId: row.id,
        dedupeKey: `action.failed:${row.id}`,
      });
      await endDispatch(tx, row, 'failed');
      return failed;
    }
    case 'not_sent': {
      await tx
        .updateTable('approval')
        .set({ state: 'retired', retired_reason: 'presend_failure' })
        .where('action_id', '=', row.id)
        .where('state', '=', 'consumed')
        .execute();
      const back = await tx
        .updateTable('action')
        .set({ state: 'proposed', claimed_by: null, claimed_at: null, version: sql`version + 1` })
        .where('id', '=', row.id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await endDispatch(tx, row, 'proposed');
      return back;
    }
    case 'unknown': {
      const unknown = await tx
        .updateTable('action')
        .set({ state: 'unknown', uncertain_since: sql`now()`, version: sql`version + 1` })
        .where('id', '=', row.id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await writeNotification(tx, {
        workspaceId: row.workspace_id,
        principalId: row.claimed_by ?? row.created_by,
        priority: 0,
        kind: 'action.unknown',
        roomId: row.room_id,
        subjectKind: 'action',
        subjectId: row.id,
        dedupeKey: `action.unknown:${row.id}`,
      });
      const since = unknown.uncertain_since ?? new Date();
      await enqueue(tx, {
        lane: 'web',
        kind: 'action.reconcile',
        workspaceId: row.workspace_id,
        payload: { action_id: row.id },
        dedupeKey: reconcileDedupeKey(row.id, 0),
        runAt: new Date(since.getTime() + FIRST_RECONCILE_DELAY_MS),
      });
      await endDispatch(tx, row, 'unknown');
      return unknown;
    }
  }
}

/** The hooks and the timeout-job cleanup of a `posted` exit; its state event came from `postedTransition`. */
async function endHooksOnly(tx: Tx, row: ActionRow, to: ActionState): Promise<void> {
  await tx
    .deleteFrom('job')
    .where('dedupe_key', '=', `action.dispatch_timeout:${row.id}`)
    .where('state', '=', 'queued')
    .execute();
  await runDispatchEndHooks(tx, {
    workspaceId: row.workspace_id,
    actionId: row.id,
    roomId: row.room_id,
    taskId: row.task_id,
    to,
  });
}
