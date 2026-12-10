import { CheckpointInput } from '@koinos/contracts';
import { bridgeCheckpoint } from '@koinos/core';
import type { Tool } from './index.js';

export const checkpointTool: Tool = {
  name: 'checkpoint',
  description:
    'Save your progress on the task so a later attempt can continue from it. Call it after each meaningful step.',
  inputSchema: {
    type: 'object',
    properties: {
      completed_steps: { type: 'array', items: { type: 'string' } },
      next_step: { type: 'string' },
      open_questions: { type: 'array', items: { type: 'string' } },
      evidence_refs: { type: 'array', items: { type: 'string' } },
      notes: { type: 'string' },
    },
    required: ['completed_steps', 'next_step'],
  },
  call: ({ db, auth, args, callId }) =>
    bridgeCheckpoint(db, auth, CheckpointInput.parse(args), callId),
};
