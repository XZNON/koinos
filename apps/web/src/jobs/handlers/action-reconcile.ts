import { enqueue } from '@koinos/db';
import { reconcileAction, reconcileDedupeKey, reconcileRunAt } from '@koinos/core';
import type { ConnectorAuth } from '@koinos/contracts';
import type { JobHandler } from '../loop.js';

const MAX_RETRY_AFTER_MS = 60_000;

/**
 * `action.reconcile` (09 §3.4): one read-only reconcile under the claimant's cached user token,
 * else the installation's system token, else `read_failed('no_credential')` (ruling 4). While the
 * action stays `unknown` the next job in the chain is scheduled, so a failed read or a missing
 * credential never ends the checks. A `retried` action is read once, to record what was found.
 */
export const actionReconcile: JobHandler = async (job, { db, registry, cache }) => {
  const payload = job.payload as { action_id?: unknown };
  const actionId = typeof payload.action_id === 'string' ? payload.action_id : null;
  if (!actionId) return;
  const n = Number(job.dedupe_key?.split(':').pop() ?? 0) || 0;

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
  if (!run) return;
  const auth = used as ConnectorAuth | null;
  if (run.outcome.kind === 'read_failed' && run.outcome.reason === 'auth_expired' && auth) {
    if (auth.kind === 'forge_user') cache.evictUser(auth.installationId, auth.accountId);
    else cache.evictSystem(auth.installationId);
  }
  if (run.state !== 'unknown') return;

  const action = await db
    .selectFrom('action')
    .select(['workspace_id', 'uncertain_since'])
    .where('id', '=', actionId)
    .executeTakeFirst();
  if (!action?.uncertain_since) return;
  const now = new Date();
  let runAt = reconcileRunAt(n + 1, action.uncertain_since, now);
  if (run.outcome.kind === 'read_failed' && run.outcome.retryAfterMs) {
    const wait = new Date(now.getTime() + Math.min(run.outcome.retryAfterMs, MAX_RETRY_AFTER_MS));
    if (wait > runAt) runAt = wait;
  }
  await enqueue(db, {
    lane: 'web',
    kind: 'action.reconcile',
    workspaceId: action.workspace_id,
    payload: { action_id: actionId },
    dedupeKey: reconcileDedupeKey(actionId, n + 1),
    runAt,
  });
};
