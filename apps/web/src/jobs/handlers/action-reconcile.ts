import { enqueue } from '@koinos/db';
import { reconcileAction, reconcileDedupeKey, reconcileRunAt } from '@koinos/core';
import type { ConnectorAuth } from '@koinos/contracts';
import type { JobHandler } from '../loop.js';

const MAX_RETRY_AFTER_MS = 60_000;

/**
 * `action.reconcile` (09 §3.4, ruling 10). The next job of the chain (`n + 1`, dedupe-keyed) is
 * queued first, while the action is still `unknown`, so a dead job, a missing credential or a
 * failed read ends only this `n`. Then one read-only reconcile under the claimant's cached user
 * token, else the installation's system token, else `read_failed('no_credential')` (ruling 4).
 * A `retried` action is read once, to record what was found.
 */
export const actionReconcile: JobHandler = async (job, { db, registry, cache }) => {
  const payload = job.payload as { action_id?: unknown };
  const actionId = typeof payload.action_id === 'string' ? payload.action_id : null;
  if (!actionId) return;
  const n = Number(job.dedupe_key?.split(':').pop() ?? 0) || 0;

  const action = await db
    .selectFrom('action')
    .select(['workspace_id', 'state', 'uncertain_since'])
    .where('id', '=', actionId)
    .executeTakeFirst();
  if (action?.state === 'unknown' && action.uncertain_since) {
    await enqueue(db, {
      lane: 'web',
      kind: 'action.reconcile',
      workspaceId: action.workspace_id,
      payload: { action_id: actionId },
      dedupeKey: reconcileDedupeKey(actionId, n + 1),
      runAt: reconcileRunAt(n + 1, action.uncertain_since, new Date()),
    });
  }

  let used: ConnectorAuth | null = null;
  const run = await reconcileAction(db, registry, actionId, (ctx) => {
    const apiBaseUrl = cache.getApiBaseUrl(ctx.installationId);
    if (!apiBaseUrl) return null;
    const accountId = ctx.request.publisherAccountId;
    const user = cache.getUser(ctx.installationId, accountId);
    const system = cache.getSystem(ctx.installationId);
    used = user
      ? {
          kind: 'forge_user',
          installationId: ctx.installationId,
          apiBaseUrl,
          accountId,
          token: user,
        }
      : system
        ? { kind: 'forge_system', installationId: ctx.installationId, apiBaseUrl, token: system }
        : null;
    return used;
  });
  const auth = used as ConnectorAuth | null;
  if (run?.outcome.kind === 'read_failed' && run.outcome.retryAfterMs) {
    // Jira said 429 with Retry-After: honour it, at most 60 s, for the already-queued next job (09 §3.5).
    const wait = Math.min(run.outcome.retryAfterMs, MAX_RETRY_AFTER_MS);
    const key = reconcileDedupeKey(actionId, n + 1);
    const queued = await db
      .selectFrom('job')
      .select('run_at')
      .where('dedupe_key', '=', key)
      .where('state', '=', 'queued')
      .executeTakeFirst();
    const due = new Date(Date.now() + wait);
    if (queued && queued.run_at < due) {
      await db
        .updateTable('job')
        .set({ run_at: due })
        .where('dedupe_key', '=', key)
        .where('state', '=', 'queued')
        .execute();
    }
  }
  if (run?.outcome.kind === 'read_failed' && run.outcome.reason === 'auth_expired' && auth) {
    if (auth.kind === 'forge_user') cache.evictUser(auth.installationId, auth.accountId);
    else cache.evictSystem(auth.installationId);
  }
};
