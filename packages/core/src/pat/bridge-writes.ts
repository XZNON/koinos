import type {
  PatProposeDecisionInput,
  PatProposeSendInput,
  ProposeDecisionOutput,
  PatSaveDraftInput,
  ProposeSendOutput,
  SaveDraftOutput,
} from '@koinos/contracts';
import type { Db } from '@koinos/db';
import type { ConnectorRegistry } from '../connectors/registry.js';
import { runCommand } from '../commands/receipts.js';
import { proposeDecisionTx } from '../decisions/propose.js';
import { authorizeRoom } from '../places/rooms.js';
import { KoinosError } from '../errors.js';
import { proposeSendCommand } from '../sends/actions.js';
import { createArtifactCommand, saveDraftCommand } from '../sends/artifacts.js';
import type { PatAuth } from './token.js';

/**
 * PAT `save_draft` (07): authority is the person's (they must read the room and control it, INV-22,
 * checked with the room's `control_generation`); the revision is written by the agent. There is no
 * manifest, so the effective sources are the declared ones plus the head's carried ones (07).
 * Saving never sends anything.
 */
export async function patSaveDraft(
  db: Db,
  auth: PatAuth,
  input: PatSaveDraftInput,
): Promise<SaveDraftOutput> {
  const common = {
    commandKey: input.command_key,
    controlGeneration: input.control_generation,
    body: input.body,
    basedOnDecisionRevisionIds: input.based_on_decision_revision_ids,
    citesPublicationIds: input.cites_publication_ids,
  };
  if (!input.artifact_id) {
    if (input.base_rev_no !== 0 || !input.title || !input.room_id) {
      throw new KoinosError(
        'validation_failed',
        'A new draft needs room_id, a title and base_rev_no 0',
      );
    }
    const out = await createArtifactCommand(
      db,
      auth.agent,
      input.room_id,
      { ...common, title: input.title },
      undefined,
      auth.person,
    );
    return {
      artifact_id: out.body.id,
      rev_no: out.body.revision.revNo,
      stale: out.body.revision.stale,
    };
  }
  const out = await saveDraftCommand(
    db,
    auth.agent,
    input.artifact_id,
    { ...common, baseRevNo: input.base_rev_no },
    undefined,
    auth.person,
  );
  return {
    artifact_id: out.body.id,
    rev_no: out.body.revision.revNo,
    stale: out.body.revision.stale,
  };
}

/**
 * PAT `propose_send` (07): a `proposed` action on the draft's head. Only proposes: a PAT has no
 * approve or confirm path (INV-12), and the person's own controller check applies.
 */
export async function patProposeSend(
  db: Db,
  auth: PatAuth,
  connectors: ConnectorRegistry,
  input: PatProposeSendInput,
): Promise<ProposeSendOutput> {
  const out = await proposeSendCommand(
    db,
    auth.agent,
    connectors,
    input.artifact_id,
    {
      commandKey: input.command_key,
      controlGeneration: input.control_generation,
      connector: 'jira',
      operation: 'comment.create',
      target: { issueKey: input.issue_key },
      audience: input.audience ?? { issue: true },
    },
    undefined,
    auth.person,
  );
  return {
    action_id: out.body.id,
    state: 'proposed',
    holds: out.body.holds
      .filter((h) => h.state === 'active')
      .map((h) => ({ kind: h.kind, reason: h.reason })),
  };
}

/**
 * PAT `propose_decision` (07): a `proposed` revision written by the agent in a room the person can
 * read and post in. It never approves: only a person with the decision authority does (INV-25).
 */
export async function patProposeDecision(
  db: Db,
  auth: PatAuth,
  input: PatProposeDecisionInput,
): Promise<ProposeDecisionOutput> {
  const out = await runCommand<ProposeDecisionOutput>(
    db,
    {
      principalId: auth.agent.principalId,
      commandKey: input.command_key,
      routeId: 'mcp pat propose_decision',
      authorize: async (d) => {
        await authorizeRoom(d, auth.person, input.room_id, 'room.read');
        await authorizeRoom(d, auth.person, input.room_id, 'room.post');
      },
      body: input,
    },
    async (tx) => {
      const revision = await proposeDecisionTx(tx, auth.agent, input.room_id, {
        key: input.key,
        value: input.value,
        rationale: input.rationale,
        releaseScope: 'room',
        sourceMessageIds: input.source_message_ids,
        expectedHeadRevNo: input.expected_head_rev_no,
      });
      return {
        status: 200,
        body: {
          revision_id: revision.id,
          decision_id: revision.decisionId,
          rev_no: revision.revNo,
          status: 'proposed' as const,
        },
      };
    },
  );
  return out.body;
}
