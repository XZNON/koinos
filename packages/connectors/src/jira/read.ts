import type { ConnectorAuth, ReadRequest, ReadResult } from '@koinos/contracts';
import { jiraGet, type JiraGetOptions } from './http.js';

type Category = 'new' | 'indeterminate' | 'done';
const CATEGORIES: readonly string[] = ['new', 'indeterminate', 'done'];

const obj = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : undefined;

/**
 * `issue.get` (09 §3.1): `GET {apiBaseUrl}/rest/api/3/issue/{key}?fields=summary,status` under the
 * viewer's own credential. GET only (C-2); never throws (C-1); the credential and the issue body
 * are never logged (C-5). The caller shows the result and stores none of it (DN-11). `url` is the
 * relative `/browse/<key>`: only the caller knows the site URL.
 */
export async function readIssue(
  req: ReadRequest,
  auth: ConnectorAuth,
  opts: Omit<JiraGetOptions, 'token'> = {},
): Promise<ReadResult> {
  const base = auth.apiBaseUrl.replace(/\/+$/, '');
  const res = await jiraGet(
    `${base}/rest/api/3/issue/${encodeURIComponent(req.issueKey)}?fields=summary,status`,
    '/rest/api/3/issue/{key}',
    { ...opts, token: auth.token },
  );
  if (!res) return { kind: 'failed', reason: 'unavailable' };
  if (res.status === 404 || res.status === 403) return { kind: 'not_found' };
  if (res.status === 401) return { kind: 'failed', reason: 'auth_expired' };
  if (res.status === 429) {
    return {
      kind: 'failed',
      reason: 'rate_limited',
      ...(res.retryAfterMs !== undefined ? { retryAfterMs: res.retryAfterMs } : {}),
    };
  }
  if (res.status !== 200) return { kind: 'failed', reason: 'unavailable' };

  const fields = obj(obj(res.body)?.fields);
  const status = obj(fields?.status);
  const summary = fields?.summary;
  const statusName = status?.name;
  if (typeof summary !== 'string' || typeof statusName !== 'string') {
    return { kind: 'failed', reason: 'unavailable' };
  }
  const key = obj(res.body)?.key;
  const category = obj(status?.statusCategory)?.key;
  return {
    kind: 'ok',
    issue: {
      key: typeof key === 'string' ? key : req.issueKey,
      summary,
      status: statusName,
      statusCategory:
        typeof category === 'string' && CATEGORIES.includes(category)
          ? (category as Category)
          : 'indeterminate',
      url: `/browse/${encodeURIComponent(req.issueKey)}`,
    },
  };
}
