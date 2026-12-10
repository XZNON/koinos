import type { ConnectorAuth, SendOutcome, SendRequest } from '@koinos/contracts';
import { markdownToAdf, MAX_BODY_BYTES } from './adf.js';
import { jiraGet, jiraPost, type JiraGetOptions } from './http.js';

export const SEND_TIMEOUT_MS = 10_000;
export const PROPERTY_TIMEOUT_MS = 5_000;
export const ACTION_PROPERTY = 'koinos.action';

/** DN-15 seam: consulted after the 201 is read. `drop` pretends the reply was lost (S13 owns the flag). */
export type ReplyFilter = (req: SendRequest) => 'pass' | 'drop';

export interface SendOptions {
  signal?: AbortSignal;
  log?: JiraGetOptions['log'];
  throttle?: JiraGetOptions['throttle'];
  replyFilter?: ReplyFilter;
  timeoutMs?: number;
  propertyTimeoutMs?: number;
}

const obj = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : undefined;

/**
 * `comment.create` (09 §3.2): exactly one POST, never retried (C-2, INV-17), carrying the
 * `koinos.action` property (INV-16), under the publisher's own user token so Jira shows them as
 * author. Never throws; the token and the body are never logged (C-5).
 */
export async function sendComment(
  req: SendRequest,
  auth: ConnectorAuth,
  opts: SendOptions = {},
): Promise<SendOutcome> {
  if (Buffer.byteLength(req.bodyMarkdown, 'utf8') > MAX_BODY_BYTES) {
    return { kind: 'rejected', reason: 'too_large', status: 413, detail: 'Body exceeds 32 KB' };
  }
  const base = auth.apiBaseUrl.replace(/\/+$/, '');
  const issue = encodeURIComponent(req.target.issueKey);
  const common = {
    token: auth.token,
    actionId: req.actionId,
    ...(opts.log ? { log: opts.log } : {}),
    ...(opts.throttle ? { throttle: opts.throttle } : {}),
    ...(opts.signal ? { signal: opts.signal } : {}),
  };
  const res = await jiraPost(
    `${base}/rest/api/3/issue/${issue}/comment`,
    '/rest/api/3/issue/{key}/comment',
    {
      body: markdownToAdf(req.bodyMarkdown),
      properties: [{ key: ACTION_PROPERTY, value: { actionId: req.actionId, v: 1 } }],
    },
    { ...common, timeoutMs: opts.timeoutMs ?? SEND_TIMEOUT_MS },
  );
  if (res.kind === 'not_written') return { kind: 'not_sent', reason: 'connect_failed' };
  if (res.kind === 'lost') {
    return { kind: 'unknown', reason: res.reason, detail: 'No reply from Jira' };
  }
  const { status } = res;
  if (status === 401) return { kind: 'not_sent', reason: 'auth_expired' };
  if (status === 429) {
    return {
      kind: 'not_sent',
      reason: 'rate_limited',
      ...(res.retryAfterMs !== undefined ? { retryAfterMs: res.retryAfterMs } : {}),
    };
  }
  if (status === 400 || status === 403 || status === 404 || status === 413) {
    const reason = { 400: 'invalid', 403: 'forbidden', 404: 'not_found', 413: 'too_large' }[
      status
    ] as 'invalid' | 'forbidden' | 'not_found' | 'too_large';
    return { kind: 'rejected', reason, status, detail: `Jira answered ${status}` };
  }
  if (status !== 201) {
    return status >= 400 && status < 500
      ? { kind: 'rejected', reason: 'invalid', status, detail: `Jira answered ${status}` }
      : { kind: 'unknown', reason: 'server_error', detail: `Jira answered ${status}` };
  }

  const comment = obj(res.body);
  const id = comment?.id;
  const author = obj(comment?.author)?.accountId;
  if (typeof id !== 'string' || author !== req.publisherAccountId) {
    return { kind: 'unknown', reason: 'receipt_mismatch', detail: 'Unexpected comment author' };
  }
  if (opts.replyFilter?.(req) === 'drop') {
    return { kind: 'unknown', reason: 'connection_reset', detail: 'Reply dropped' };
  }
  const prop = await jiraGet(
    `${base}/rest/api/3/comment/${encodeURIComponent(id)}/properties/${ACTION_PROPERTY}`,
    '/rest/api/3/comment/{id}/properties/{key}',
    { ...common, timeoutMs: opts.propertyTimeoutMs ?? PROPERTY_TIMEOUT_MS },
  );
  let markerVerified = false;
  if (prop?.status === 404) {
    return { kind: 'unknown', reason: 'receipt_mismatch', detail: 'Comment has no marker' };
  }
  if (prop?.status === 200) {
    const value = obj(obj(prop.body)?.value);
    if (value?.actionId !== req.actionId) {
      return { kind: 'unknown', reason: 'receipt_mismatch', detail: 'Marker names another action' };
    }
    markerVerified = true;
  }
  return {
    kind: 'confirmed',
    receipt: {
      commentId: id,
      issueKey: req.target.issueKey,
      authorAccountId: author,
      created: typeof comment?.created === 'string' ? comment.created : new Date().toISOString(),
      markerVerified,
      url: `/browse/${issue}?focusedCommentId=${encodeURIComponent(id)}`,
    },
  };
}
