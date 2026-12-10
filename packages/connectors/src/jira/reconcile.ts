import type {
  ConnectorAuth,
  ProviderReceipt,
  ReconcileOutcome,
  ReconcileRequest,
} from '@koinos/contracts';
import { fingerprintAdf } from './adf.js';
import { jiraGet, type JiraGetOptions } from './http.js';
import { ACTION_PROPERTY } from './send.js';

const PAGE = 100;
const MAX_PAGES = 50;
const WINDOW_MS = 5 * 60 * 1000;

const accountIdOf = (author: unknown): string => {
  const id = (author as { accountId?: unknown } | null | undefined)?.accountId;
  return typeof id === 'string' ? id : '';
};
const obj = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : undefined;

type Match = Pick<ProviderReceipt, 'commentId' | 'authorAccountId' | 'created'> & {
  bodyMatches: boolean;
};

/**
 * Reconcile (09 §3.4): GET only (C-2). Pages the issue's comments, newest first, until one is
 * older than `claimedAt - 5 min`, and looks for the `koinos.action` marker. It keeps only IDs,
 * author, created time and booleans; other comments' text is fingerprinted and dropped.
 */
export async function reconcileComment(
  req: ReconcileRequest,
  auth: ConnectorAuth,
  opts: Omit<JiraGetOptions, 'token'> = {},
): Promise<ReconcileOutcome> {
  const base = auth.apiBaseUrl.replace(/\/+$/, '');
  const issue = encodeURIComponent(req.target.issueKey);
  const floor = new Date(req.claimedAt).getTime() - WINDOW_MS;
  const matches: Match[] = [];
  let scannedThrough = new Date().toISOString();
  for (let page = 0, startAt = 0; page < MAX_PAGES; page += 1) {
    const res = await jiraGet(
      `${base}/rest/api/3/issue/${issue}/comment?orderBy=-created&expand=properties&maxResults=${PAGE}&startAt=${startAt}`,
      '/rest/api/3/issue/{key}/comment',
      { ...opts, token: auth.token, actionId: req.actionId },
    );
    if (!res) return { kind: 'read_failed', reason: 'unavailable' };
    if (res.status === 401) return { kind: 'read_failed', reason: 'auth_expired' };
    if (res.status === 403 || res.status === 404)
      return { kind: 'read_failed', reason: 'forbidden' };
    if (res.status === 429) {
      return {
        kind: 'read_failed',
        reason: 'rate_limited',
        ...(res.retryAfterMs !== undefined ? { retryAfterMs: res.retryAfterMs } : {}),
      };
    }
    const body = obj(res.body);
    const comments = body?.comments;
    if (res.status !== 200 || !Array.isArray(comments)) {
      return { kind: 'read_failed', reason: 'unavailable' };
    }
    let reachedOld = false;
    for (const raw of comments) {
      const c = obj(raw);
      const created = typeof c?.created === 'string' ? c.created : '';
      const at = Date.parse(created);
      if (Number.isFinite(at)) {
        scannedThrough = created;
        if (at < floor) {
          reachedOld = true;
          break;
        }
      }
      const props = Array.isArray(c?.properties) ? c.properties : [];
      const marker = props
        .map(obj)
        .find((p) => p?.key === ACTION_PROPERTY && obj(p.value)?.actionId === req.actionId);
      if (!marker || typeof c?.id !== 'string') continue;
      matches.push({
        commentId: c.id,
        authorAccountId: accountIdOf(c.author),
        created,
        bodyMatches: fingerprintAdf(c.body) === req.bodyFingerprint,
      });
    }
    const total = typeof body?.total === 'number' ? body.total : 0;
    startAt += comments.length;
    if (reachedOld || comments.length === 0 || startAt >= total) break;
  }
  const only = matches.length === 1 ? matches[0] : undefined;
  if (only && only.authorAccountId === req.publisherAccountId && only.bodyMatches) {
    return {
      kind: 'found',
      receipt: {
        commentId: only.commentId,
        issueKey: req.target.issueKey,
        authorAccountId: only.authorAccountId,
        created: only.created,
        markerVerified: true,
        url: `/browse/${issue}?focusedCommentId=${encodeURIComponent(only.commentId)}`,
      },
    };
  }
  if (matches.length > 0) return { kind: 'mismatch', matches };
  return { kind: 'not_found', scannedThrough };
}
