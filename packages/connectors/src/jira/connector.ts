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
import type { JiraGetOptions } from './http.js';
import { readIssue } from './read.js';

/**
 * The Jira connector (09 §1). This slice implements `issue.get`; S6 adds comment send and
 * reconcile. Until then `send` and `reconcile` answer "definitely nothing happened" and nothing
 * calls them, because only S6 registers send paths.
 */
export function createJiraConnector(log?: JiraGetOptions['log']): Connector {
  return {
    id: 'jira',
    contractVersion: 1,
    capabilities: (): ConnectorCapabilities => ({
      send: [],
      read: ['issue.get'],
      reconcile: false,
    }),
    send: (_req: SendRequest, _auth: ConnectorAuth): Promise<SendOutcome> =>
      Promise.resolve({ kind: 'not_sent', reason: 'connect_failed' }),
    reconcile: (_req: ReconcileRequest, _auth: ConnectorAuth): Promise<ReconcileOutcome> =>
      Promise.resolve({ kind: 'read_failed', reason: 'unavailable' }),
    read: (req: ReadRequest, auth: ConnectorAuth, signal: AbortSignal): Promise<ReadResult> =>
      readIssue(req, auth, { signal, ...(log ? { log } : {}) }),
  };
}
