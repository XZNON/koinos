import { ProposeSendInput } from '@koinos/contracts';
import { bridgeProposeSend } from '@koinos/core';
import type { Tool } from './index.js';

export const proposeSendTool: Tool = {
  name: 'propose_send',
  description:
    'Propose posting the draft as a comment on a Jira issue. This only proposes: a person with the publisher role must approve it and confirm it in Jira. You cannot approve or confirm.',
  inputSchema: {
    type: 'object',
    properties: {
      artifact_id: { type: 'string', format: 'uuid' },
      issue_key: { type: 'string', description: 'For example CKO-1' },
    },
    required: ['artifact_id', 'issue_key'],
  },
  call: ({ db, auth, args, callId, connectors }) =>
    bridgeProposeSend(db, auth, connectors, ProposeSendInput.parse(args), callId),
};
