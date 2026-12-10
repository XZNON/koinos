// The connector contract, verbatim from 09 §1. `packages/connectors` implements it; `core`
// re-exports `Connector` as its port and never imports the implementations.

export type ConnectorId = 'jira';
export interface ConnectorCapabilities {
  send: Array<'comment.create'>;
  read: Array<'issue.get' | 'comment.list'>;
  reconcile: boolean;
}
/** Credential for one call. Never persisted; never passed to the worker lane or to a run. */
export type ConnectorAuth =
  | {
      kind: 'forge_user';
      installationId: string;
      apiBaseUrl: string;
      accountId: string;
      token: string;
    } // x-forge-oauth-user
  | { kind: 'forge_system'; installationId: string; apiBaseUrl: string; token: string }; // x-forge-oauth-system
export interface SendRequest {
  actionId: string; // marker value; also the idempotency marker (INV-16)
  operation: 'comment.create';
  target: { cloudId: string; issueKey: string };
  audience: { issue: true }; // V1: everyone who can see the issue; restricted visibility is not in V1
  bodyMarkdown: string; // exact text of action.artifact_revision_id
  bodyFingerprint: string; // sha256 hex of normalized plain text (§3.3)
  publisherAccountId: string; // principal.atlassian_account_id of the claiming publisher
}
export type SendOutcome =
  | { kind: 'confirmed'; receipt: ProviderReceipt }
  | {
      kind: 'rejected';
      reason: 'forbidden' | 'not_found' | 'invalid' | 'too_large';
      status: number;
      detail: string;
    }
  | {
      kind: 'not_sent';
      reason: 'auth_expired' | 'rate_limited' | 'connect_failed';
      retryAfterMs?: number;
    } // definitely no effect
  | {
      kind: 'unknown';
      reason: 'timeout' | 'connection_reset' | 'server_error' | 'receipt_mismatch';
      detail: string;
    };
export interface ProviderReceipt {
  commentId: string;
  issueKey: string;
  authorAccountId: string;
  created: string;
  markerVerified: boolean;
  url: string;
}
export interface ReconcileRequest {
  actionId: string;
  target: SendRequest['target'];
  publisherAccountId: string;
  bodyFingerprint: string;
  claimedAt: string;
}
export type ReconcileOutcome =
  | { kind: 'found'; receipt: ProviderReceipt } // exactly one marker match, author and body match
  | {
      kind: 'mismatch';
      matches: Array<
        Pick<ProviderReceipt, 'commentId' | 'authorAccountId' | 'created'> & {
          bodyMatches: boolean;
        }
      >;
    }
  | { kind: 'not_found'; scannedThrough: string } // no marker in comments created >= claimedAt - 5 min
  | {
      kind: 'read_failed';
      reason: 'no_credential' | 'auth_expired' | 'rate_limited' | 'forbidden' | 'unavailable';
      retryAfterMs?: number;
    };
export type ReadRequest = { op: 'issue.get'; cloudId: string; issueKey: string };
export type ReadResult =
  | {
      kind: 'ok';
      issue: {
        key: string;
        summary: string;
        status: string;
        statusCategory: 'new' | 'indeterminate' | 'done';
        url: string;
      };
    }
  | { kind: 'not_found' } // missing or not visible to the credential; indistinguishable
  | {
      kind: 'failed';
      reason: 'auth_expired' | 'rate_limited' | 'unavailable';
      retryAfterMs?: number;
    };
export interface Connector {
  readonly id: ConnectorId;
  readonly contractVersion: 1;
  capabilities(): ConnectorCapabilities;
  /** The `bodyFingerprint` of a Markdown body (09 §3.3). Core asks the connector; it never builds ADF. */
  fingerprint(markdown: string): string;
  send(req: SendRequest, auth: ConnectorAuth, signal: AbortSignal): Promise<SendOutcome>;
  reconcile(
    req: ReconcileRequest,
    auth: ConnectorAuth,
    signal: AbortSignal,
  ): Promise<ReconcileOutcome>; // read-only, always
  read(req: ReadRequest, auth: ConnectorAuth, signal: AbortSignal): Promise<ReadResult>;
}
