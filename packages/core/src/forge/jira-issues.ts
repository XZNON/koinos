import type { ConnectorAuth, JiraIssueDto } from '@koinos/contracts';
import type { Db } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import type { ConnectorRegistry } from '../connectors/registry.js';
import { KoinosError } from '../errors.js';

const READ_TIMEOUT_MS = 10_000;

export interface ReadJiraIssueInput {
  registry: ConnectorRegistry;
  key: string;
  /** The viewer's own Forge user credential; absent for cookie requests (standalone never reads Jira, ruling 15). */
  credential: Extract<ConnectorAuth, { kind: 'forge_user' }> | undefined;
  /** Called when Jira answers 401, so the cached token is dropped (09 §2.4). */
  onAuthExpired?: (credential: ConnectorAuth) => void;
  now?: Date;
}

/**
 * `GET /jira/issues/:key` (09 §3.1): one synchronous read under the viewer's own Jira authority.
 * It touches no table but the installation lookup, and nothing it returns is stored or compiled
 * into a run (DN-11). No connector or no live installation is `422 connector_unavailable` (C-4);
 * a Jira failure is `503 connector_unavailable`; an issue Jira hides is `not_found`.
 */
export async function readJiraIssue(
  db: Db,
  actor: Actor,
  input: ReadJiraIssueInput,
): Promise<JiraIssueDto> {
  const connector = input.registry.get('jira');
  const installation = await db
    .selectFrom('forge_installation')
    .select(['installation_id', 'cloud_id', 'site_url'])
    .where('workspace_id', '=', actor.workspaceId)
    .where('revoked_at', 'is', null)
    .executeTakeFirst();
  if (!connector?.capabilities().read.includes('issue.get') || !installation) {
    throw new KoinosError('connector_unavailable', 'Jira is not connected to this workspace');
  }
  const url = `${installation.site_url.replace(/\/+$/, '')}/browse/${encodeURIComponent(input.key)}`;
  const credential = input.credential;
  if (!credential || credential.installationId !== installation.installation_id) {
    return { key: input.key, url, available: false };
  }
  const result = await connector.read(
    { op: 'issue.get', cloudId: installation.cloud_id, issueKey: input.key },
    credential,
    AbortSignal.timeout(READ_TIMEOUT_MS),
  );
  if (result.kind === 'not_found') throw new KoinosError('not_found', 'Not found');
  if (result.kind === 'failed') {
    if (result.reason === 'auth_expired') input.onAuthExpired?.(credential);
    throw new KoinosError(
      'connector_unavailable',
      'Jira is unavailable',
      {
        reason: result.reason,
        ...(result.retryAfterMs ? { retryAfterMs: result.retryAfterMs } : {}),
      },
      503,
    );
  }
  const { summary, status, statusCategory } = result.issue;
  return {
    key: result.issue.key,
    summary,
    status,
    statusCategory,
    url,
    readAt: (input.now ?? new Date()).toISOString(),
  };
}
