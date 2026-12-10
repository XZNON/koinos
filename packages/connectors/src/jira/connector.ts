import type {
  Connector,
  ConnectorAuth,
  ConnectorCapabilities,
  ReadRequest,
  ReadResult,
  ReconcileOutcome,
  ReconcileRequest,
  SendOutcome,
  SendRequest,
} from '@koinos/contracts';
import { fingerprintMarkdown } from './adf.js';
import { createBucket } from './bucket.js';
import type { JiraGetOptions } from './http.js';
import { readIssue } from './read.js';
import { reconcileComment } from './reconcile.js';
import { sendComment, type ReplyFilter } from './send.js';

export interface JiraConnectorOptions {
  /** Receives the path template, status, latency and action ID of each call (C-5). */
  log?: JiraGetOptions['log'];
  /** DN-15 seam for S13: may pretend a reply was lost after the comment exists. */
  replyFilter?: ReplyFilter;
}

/** The Jira connector (09 §1): `issue.get`, `comment.create`, and read-only reconcile. */
export function createJiraConnector(options: JiraConnectorOptions = {}): Connector {
  const { log, replyFilter } = options;
  const bucket = createBucket();
  const common = (auth: ConnectorAuth, signal: AbortSignal) => ({
    signal,
    throttle: () => bucket.acquire(auth.installationId),
    ...(log ? { log } : {}),
  });
  return {
    id: 'jira',
    contractVersion: 1,
    capabilities: (): ConnectorCapabilities => ({
      send: ['comment.create'],
      read: ['issue.get'],
      reconcile: true,
    }),
    fingerprint: fingerprintMarkdown,
    send: (req: SendRequest, auth: ConnectorAuth, signal: AbortSignal): Promise<SendOutcome> =>
      sendComment(req, auth, { ...common(auth, signal), ...(replyFilter ? { replyFilter } : {}) }),
    reconcile: (
      req: ReconcileRequest,
      auth: ConnectorAuth,
      signal: AbortSignal,
    ): Promise<ReconcileOutcome> => reconcileComment(req, auth, common(auth, signal)),
    read: (req: ReadRequest, auth: ConnectorAuth, signal: AbortSignal): Promise<ReadResult> =>
      readIssue(req, auth, common(auth, signal)),
  };
}
