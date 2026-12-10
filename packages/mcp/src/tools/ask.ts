import { AskInput } from '@koinos/contracts';
import { bridgeAsk } from '@koinos/core';
import type { Tool } from './index.js';

export const askTool: Tool = {
  name: 'ask',
  description:
    "Ask another room's agent a question. The answer comes back only if that room's disclosure owner releases it; until then you get nothing. End your turn after calling it.",
  inputSchema: {
    type: 'object',
    properties: {
      room_id: { type: 'string', format: 'uuid', description: 'The room to ask' },
      question: { type: 'string', maxLength: 4000 },
      agent_id: {
        type: 'string',
        format: 'uuid',
        description: "Optional; defaults to the room's master",
      },
    },
    required: ['room_id', 'question'],
  },
  call: ({ db, auth, args, callId }) => bridgeAsk(db, auth, AskInput.parse(args), callId),
};
