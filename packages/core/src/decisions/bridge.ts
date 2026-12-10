import type { ProposeDecisionInput, ProposeDecisionOutput } from '@koinos/contracts';
import type { Db } from '@koinos/db';
import { runCommand } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import type { RunAuth } from '../runs/token.js';
import { agentActor, assertRunGeneration } from '../sends/run-guards.js';
import { proposeDecisionTx } from './propose.js';

/**
 * `propose_decision` for a run token (07): a `proposed` revision in the run's audience room only
 * (a Home run writes only its Home), with `proposed_in_run_id` set. The run is locked and live, its
 * control generation is checked (INV-22) and the JSON-RPC id is the command key (INV-24). No tool
 * approves a decision: authority stays with a person holding `decision_authority`.
 */
export async function bridgeProposeDecision(
  db: Db,
  auth: RunAuth,
  input: ProposeDecisionInput,
  callId: string | number,
): Promise<ProposeDecisionOutput> {
  if (auth.readOnly || !auth.toolGrant.includes('propose_decision')) {
    throw new KoinosError('forbidden', 'This tool is not available to this run');
  }
  const out = await runCommand<ProposeDecisionOutput>(
    db,
    {
      principalId: auth.agentPrincipalId,
      commandKey: `run:${auth.runId}:${String(callId)}`,
      routeId: 'mcp propose_decision',
      authorize: async () => {},
      body: input,
    },
    async (tx) => {
      await assertRunGeneration(tx, auth, auth.audienceRoomId);
      const revision = await proposeDecisionTx(
        tx,
        agentActor(auth),
        auth.audienceRoomId,
        {
          key: input.key,
          value: input.value,
          rationale: input.rationale,
          releaseScope: 'room',
          sourceMessageIds: input.source_message_ids,
          expectedHeadRevNo: input.expected_head_rev_no,
        },
        { runId: auth.runId },
      );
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
