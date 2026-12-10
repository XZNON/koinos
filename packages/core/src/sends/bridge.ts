import type {
  ProposeSendInput,
  ProposeSendOutput,
  SaveDraftInput,
  SaveDraftOutput,
} from '@koinos/contracts';
import type { Db } from '@koinos/db';
import type { ConnectorRegistry } from '../connectors/registry.js';
import { KoinosError } from '../errors.js';
import type { RunAuth } from '../runs/token.js';
import { proposeSendCommand } from './actions.js';
import { createArtifactCommand, saveDraftCommand } from './artifacts.js';
import { agentActor } from './run-guards.js';

/** The idempotency key of a tool call (INV-24). */
const callKey = (auth: RunAuth, callId: string | number): string =>
  `run:${auth.runId}:${String(callId)}`;

/**
 * `save_draft` for a run token (07): a new artifact (no `artifact_id`, `base_rev_no` 0) or the next
 * revision. The run's manifest sources join the effective sources, `run_id` is stored, the room is
 * always the run's audience room, and the control generation is checked (INV-22).
 */
export async function bridgeSaveDraft(
  db: Db,
  auth: RunAuth,
  input: SaveDraftInput,
  callId: string | number,
): Promise<SaveDraftOutput> {
  const run = { auth, tool: 'save_draft' } as const;
  const actor = agentActor(auth);
  const commandKey = callKey(auth, callId);
  if (!input.artifact_id) {
    if (input.base_rev_no !== 0 || !input.title) {
      throw new KoinosError('validation_failed', 'A new draft needs a title and base_rev_no 0');
    }
    const out = await createArtifactCommand(
      db,
      actor,
      auth.audienceRoomId,
      {
        commandKey,
        controlGeneration: 0,
        title: input.title,
        body: input.body,
        basedOnDecisionRevisionIds: input.based_on_decision_revision_ids,
        citesPublicationIds: input.cites_publication_ids,
      },
      run,
    );
    return {
      artifact_id: out.body.id,
      rev_no: out.body.revision.revNo,
      stale: out.body.revision.stale,
    };
  }
  const out = await saveDraftCommand(
    db,
    actor,
    input.artifact_id,
    {
      commandKey,
      controlGeneration: 0,
      baseRevNo: input.base_rev_no,
      body: input.body,
      basedOnDecisionRevisionIds: input.based_on_decision_revision_ids,
      citesPublicationIds: input.cites_publication_ids,
    },
    run,
  );
  return {
    artifact_id: out.body.id,
    rev_no: out.body.revision.revNo,
    stale: out.body.revision.stale,
  };
}

/**
 * `propose_send` for a run token (07): a `proposed` action on the draft's head. It proposes only;
 * no tool approves or confirms (INV-12). No Jira connector or installation is `connector_unavailable`.
 */
export async function bridgeProposeSend(
  db: Db,
  auth: RunAuth,
  connectors: ConnectorRegistry,
  input: ProposeSendInput,
  callId: string | number,
): Promise<ProposeSendOutput> {
  const out = await proposeSendCommand(
    db,
    agentActor(auth),
    connectors,
    input.artifact_id,
    {
      commandKey: callKey(auth, callId),
      controlGeneration: 0,
      connector: 'jira',
      operation: 'comment.create',
      target: { issueKey: input.issue_key },
      audience: input.audience ?? { issue: true },
    },
    { auth, tool: 'propose_send' },
  );
  return {
    action_id: out.body.id,
    state: 'proposed',
    holds: out.body.holds
      .filter((h) => h.state === 'active')
      .map((h) => ({ kind: h.kind, reason: h.reason })),
  };
}
