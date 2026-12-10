import type {
  ActionDto,
  CheckAgainBody,
  ConnectorAuth,
  ReconcileOutcome,
  ReconcileRequest,
} from '@koinos/contracts';
import { withTx, type Db, type Tx } from '@koinos/db';
import { sql } from 'kysely';
import type { Actor } from '../authz/actor.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import type { Connector, ConnectorRegistry } from '../connectors/registry.js';
import { KoinosError } from '../errors.js';
import { authorizeRoom } from '../places/rooms.js';
import { actionDto, type ActionRow } from './dto.js';
import { assertRealPublisher } from './guards.js';
import { loadActionRoom } from './load.js';
import { lockAction, postedTransition, refreshConfirmReceipt } from './outcome.js';

export const CHECK_AGAIN_ROUTE_ID = 'POST /actions/:id/check-again';
const RECONCILE_TIMEOUT_MS = 30_000;

export interface ReconcileContext {
  action: ActionRow;
  connector: Connector;
  installationId: string;
  request: ReconcileRequest;
}

/**
 * What a reconcile read needs (09 §3.4): the claimant's Atlassian account, the body fingerprint of
 * the exact approved revision, and the live installation. Null when the action was never claimed,
 * the connector is gone, or the installation has gone: nothing to read.
 */
export async function loadReconcileContext(
  db: Db | Tx,
  registry: ConnectorRegistry,
  actionId: string,
): Promise<ReconcileContext | null> {
  const action = await db
    .selectFrom('action')
    .selectAll()
    .where('id', '=', actionId)
    .executeTakeFirst();
  const connector = registry.get('jira');
  if (!action || !connector || !action.claimed_by || !action.claimed_at) return null;
  const [publisher, revision, installation] = await Promise.all([
    db
      .selectFrom('principal')
      .select('atlassian_account_id')
      .where('id', '=', action.claimed_by)
      .executeTakeFirst(),
    db
      .selectFrom('artifact_revision')
      .select('body')
      .where('id', '=', action.artifact_revision_id)
      .executeTakeFirst(),
    db
      .selectFrom('forge_installation')
      .select('installation_id')
      .where('workspace_id', '=', action.workspace_id)
      .where('revoked_at', 'is', null)
      .executeTakeFirst(),
  ]);
  const target = action.target as { cloudId: string; issueKey: string };
  if (!publisher?.atlassian_account_id || !revision || !installation) return null;
  return {
    action,
    connector,
    installationId: installation.installation_id,
    request: {
      actionId,
      target,
      publisherAccountId: publisher.atlassian_account_id,
      bodyFingerprint: connector.fingerprint(revision.body),
      claimedAt: action.claimed_at.toISOString(),
    },
  };
}

/** Reads Jira (GET only) outside any transaction (INV-23). A thrown error counts as unavailable. */
export async function readReconcile(
  ctx: ReconcileContext,
  auth: ConnectorAuth | null,
): Promise<ReconcileOutcome> {
  if (!auth) return { kind: 'read_failed', reason: 'no_credential' };
  try {
    return await ctx.connector.reconcile(
      ctx.request,
      auth,
      AbortSignal.timeout(RECONCILE_TIMEOUT_MS),
    );
  } catch {
    return { kind: 'read_failed', reason: 'unavailable' };
  }
}

/**
 * Records a reconcile result (C-3, INV-17). Reconcile moves an action only `unknown -> posted`
 * (P0 resolved); `mismatch` and `not_found` store `discrepancy`; `read_failed` changes nothing. A
 * `retried` action records its receipt or discrepancy and keeps its state. Runs in `tx`.
 */
async function applyReconcileRow(
  tx: Tx,
  actionId: string,
  outcome: ReconcileOutcome,
): Promise<ActionRow> {
  const row = await lockAction(tx, actionId);
  if (!row) throw new KoinosError('not_found', 'Not found');
  if (row.state !== 'unknown' && row.state !== 'retried') return row;
  if (outcome.kind === 'found') {
    if (row.state === 'unknown') return postedTransition(tx, row, outcome.receipt);
    return tx
      .updateTable('action')
      .set({ provider_receipt: JSON.stringify(outcome.receipt) })
      .where('id', '=', actionId)
      .returningAll()
      .executeTakeFirstOrThrow();
  }
  if (outcome.kind === 'mismatch' || outcome.kind === 'not_found') {
    return tx
      .updateTable('action')
      .set({
        discrepancy: JSON.stringify({ ...outcome, checkedAt: new Date().toISOString() }),
        version: sql`version + 1`,
      })
      .where('id', '=', actionId)
      .returningAll()
      .executeTakeFirstOrThrow();
  }
  return row;
}

export async function applyReconcileInTx(
  tx: Tx,
  actionId: string,
  outcome: ReconcileOutcome,
): Promise<ActionRow> {
  const row = await applyReconcileRow(tx, actionId, outcome);
  await refreshConfirmReceipt(tx, row);
  return row;
}

export interface ReconcileRun {
  state: string;
  outcome: ReconcileOutcome;
}

/**
 * One background reconcile: read with `auth` (the caller's choice of credential), then record.
 * Returns the state afterwards and what the read said.
 */
export async function reconcileAction(
  db: Db,
  registry: ConnectorRegistry,
  actionId: string,
  authFor: (ctx: ReconcileContext) => ConnectorAuth | null,
): Promise<ReconcileRun | null> {
  const ctx = await loadReconcileContext(db, registry, actionId);
  if (!ctx) return null;
  if (ctx.action.state !== 'unknown' && ctx.action.state !== 'retried') {
    return { state: ctx.action.state, outcome: { kind: 'read_failed', reason: 'unavailable' } };
  }
  const outcome = await readReconcile(ctx, authFor(ctx));
  const row = await withTx(db, (tx) => applyReconcileInTx(tx, actionId, outcome));
  return { state: row.state, outcome };
}

export interface CheckAgainDeps {
  registry: ConnectorRegistry;
  /** The request's own Forge user credential (DN-4); absent for a cookie request. */
  credential: Extract<ConnectorAuth, { kind: 'forge_user' }> | undefined;
  onAuthExpired?: (credential: ConnectorAuth) => void;
}

/**
 * `POST /actions/:id/check-again`: 404 -> 403 -> 403 `forge_invocation_required` -> 409 (not
 * `unknown`). One read-only reconcile under the publisher's own token, synchronously (09 §3.4).
 * A replay returns the stored answer without another read.
 */
export async function checkAgainCommand(
  db: Db,
  actor: Actor,
  actionId: string,
  body: CheckAgainBody,
  deps: CheckAgainDeps,
): Promise<CommandOutcome<ActionDto>> {
  const roomId = await loadActionRoom(db, actor, actionId);
  await authorizeRoom(db, actor, roomId, 'room.read');
  await assertRealPublisher(db, actor, roomId);
  if (!deps.credential) {
    throw new KoinosError(
      'forge_invocation_required',
      'Check again from the Koinos page inside Jira',
    );
  }
  const stored = await db
    .selectFrom('command_receipt')
    .select('command_key')
    .where('principal_id', '=', actor.principalId)
    .where('command_key', '=', body.commandKey)
    .executeTakeFirst();
  let outcome: ReconcileOutcome | null = null;
  if (!stored) {
    const ctx = await loadReconcileContext(db, deps.registry, actionId);
    if (!ctx || ctx.action.state !== 'unknown') {
      throw new KoinosError('conflict', 'Only a send in an unknown state can be checked again');
    }
    if (ctx.installationId !== deps.credential.installationId) {
      throw new KoinosError(
        'forge_invocation_required',
        'Check again from the Koinos page inside Jira',
      );
    }
    outcome = await readReconcile(ctx, deps.credential);
    if (outcome.kind === 'read_failed' && outcome.reason === 'auth_expired') {
      deps.onAuthExpired?.(deps.credential);
    }
  }
  return runCommand<ActionDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: CHECK_AGAIN_ROUTE_ID,
      authorize: () => Promise.resolve(),
      params: { id: actionId },
      body,
    },
    async (tx) => {
      if (!outcome) throw new KoinosError('conflict', 'This check was already answered');
      const before = await lockAction(tx, actionId);
      if (before?.state !== 'unknown') {
        throw new KoinosError('conflict', 'Only a send in an unknown state can be checked again');
      }
      const row = await applyReconcileInTx(tx, actionId, outcome);
      return { status: 202, body: await actionDto(tx, actor, row) };
    },
  );
}
