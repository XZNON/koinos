import type { ActionDto, ConfirmBody, ConnectorAuth, SendOutcome } from '@koinos/contracts';
import type { Db } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import type { CommandOutcome } from '../commands/receipts.js';
import type { ConnectorRegistry } from '../connectors/registry.js';
import { KoinosError } from '../errors.js';
import { actionDto } from './dto.js';
import { confirmClaimCommand } from './claim.js';
import { applySendOutcome } from './outcome.js';

/** Upper bound for the whole connector call; the connector's own timeouts are tighter (09 §3.2). */
const SEND_BUDGET_MS = 20_000;

export interface ConfirmDeps {
  registry: ConnectorRegistry;
  /** The request's own Forge user credential (DN-4); absent for a cookie request. */
  credential: Extract<ConnectorAuth, { kind: 'forge_user' }> | undefined;
  /** Drops the cached token after a Jira 401 (09 §2.4). */
  onAuthExpired?: (credential: ConnectorAuth) => void;
}

const forgeRequired = (): KoinosError =>
  new KoinosError(
    'forge_invocation_required',
    'Confirm this send from the Koinos page inside Jira',
  );

/**
 * `POST /actions/:id/confirm` (09 §3.2). Order: 404 -> 403 -> 403 `forge_invocation_required` ->
 * 422 `connector_unavailable` -> receipt -> 409. The claim commits first (INV-13), then one
 * connector call outside any transaction (INV-23), then the outcome is applied and the stored
 * receipt body is refreshed (ruling 3). A replay returns the stored body and never sends (INV-16).
 */
export async function confirmSendCommand(
  db: Db,
  actor: Actor,
  actionId: string,
  body: ConfirmBody,
  deps: ConfirmDeps,
): Promise<CommandOutcome<ActionDto>> {
  const { credential } = deps;
  const claimed = await confirmClaimCommand(db, actor, actionId, body, {
    hasForgeUserToken: credential !== undefined,
    precheck: async (d) => {
      const installation = await d
        .selectFrom('forge_installation')
        .select('installation_id')
        .where('workspace_id', '=', actor.workspaceId)
        .where('revoked_at', 'is', null)
        .executeTakeFirst();
      if (!credential || installation?.installation_id !== credential.installationId) {
        throw forgeRequired();
      }
      if (!deps.registry.get('jira')) {
        throw new KoinosError('connector_unavailable', 'Jira is not connected to this workspace');
      }
    },
  });
  if (claimed.replayed || !credential) return claimed;

  const outcome = await sendClaimed(db, actionId, credential, deps.registry);
  if (outcome.kind === 'not_sent' && outcome.reason === 'auth_expired') {
    deps.onAuthExpired?.(credential);
  }
  const row = await applySendOutcome(db, {
    actionId,
    outcome,
    receipt: { actor, commandKey: body.commandKey },
  });
  return { status: 200, body: await actionDto(db, actor, row), replayed: false };
}

/** The one POST. A throw, or anything that loses the answer after the call started, is `unknown`. */
async function sendClaimed(
  db: Db,
  actionId: string,
  credential: Extract<ConnectorAuth, { kind: 'forge_user' }>,
  registry: ConnectorRegistry,
): Promise<SendOutcome> {
  const connector = registry.get('jira');
  try {
    const action = await db
      .selectFrom('action')
      .selectAll()
      .where('id', '=', actionId)
      .executeTakeFirstOrThrow();
    const revision = await db
      .selectFrom('artifact_revision')
      .select('body')
      .where('id', '=', action.artifact_revision_id)
      .executeTakeFirstOrThrow();
    if (!connector) return { kind: 'not_sent', reason: 'connect_failed' };
    const target = action.target as { cloudId: string; issueKey: string };
    return await connector.send(
      {
        actionId,
        operation: 'comment.create',
        target,
        audience: { issue: true },
        bodyMarkdown: revision.body,
        bodyFingerprint: connector.fingerprint(revision.body),
        publisherAccountId: credential.accountId,
      },
      credential,
      AbortSignal.timeout(SEND_BUDGET_MS),
    );
  } catch {
    return { kind: 'unknown', reason: 'server_error', detail: 'The send call failed' };
  }
}
