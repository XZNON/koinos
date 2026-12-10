import { RequestInputInput } from '@koinos/contracts';
import { bridgeRequestInput } from '@koinos/core';
import type { Tool } from './index.js';

export const requestInputTool: Tool = {
  name: 'request_input',
  description:
    'Ask one person in this room a question and pause the task until they reply in its thread. End your turn after calling it.',
  inputSchema: {
    type: 'object',
    properties: {
      person_id: { type: 'string', format: 'uuid', description: 'The person to ask' },
      question: { type: 'string' },
    },
    required: ['person_id', 'question'],
  },
  call: ({ db, auth, args, callId }) =>
    bridgeRequestInput(db, auth, RequestInputInput.parse(args), callId),
};
