import { ProposeDecisionInput } from '@koinos/contracts';
import { bridgeProposeDecision } from '@koinos/core';
import type { Tool } from './index.js';

export const proposeDecisionTool: Tool = {
  name: 'propose_decision',
  description:
    'Propose a decision in this room (a new key or the next revision of an existing one). A person with the decision authority approves it; nothing changes until then. Use expected_head_rev_no 0 for a new key.',
  inputSchema: {
    type: 'object',
    properties: {
      key: { type: 'string', maxLength: 120 },
      value: { type: 'string', minLength: 1, maxLength: 4000 },
      rationale: { type: 'string', maxLength: 4000 },
      source_message_ids: { type: 'array', items: { type: 'string' } },
      expected_head_rev_no: { type: 'integer', minimum: 0 },
    },
    required: ['key', 'value', 'expected_head_rev_no'],
  },
  call: ({ db, auth, args, callId }) =>
    bridgeProposeDecision(db, auth, ProposeDecisionInput.parse(args), callId),
};
