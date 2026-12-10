import { ReplyInput } from '@koinos/contracts';
import { bridgeReply } from '@koinos/core';
import type { Tool } from './index.js';

export const replyTool: Tool = {
  name: 'reply',
  description:
    'Post your answer in the room, attached to the question that started this run. Use it once.',
  inputSchema: {
    type: 'object',
    properties: { body: { type: 'string', minLength: 1, maxLength: 20000 } },
    required: ['body'],
  },
  call: ({ db, auth, args, callId }) => bridgeReply(db, auth, ReplyInput.parse(args), callId),
};
