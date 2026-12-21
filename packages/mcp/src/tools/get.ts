import { GetInput } from '@koinos/contracts';
import { bridgeGet } from '@koinos/core';
import type { Tool } from './index.js';

export const getTool: Tool = {
  name: 'get',
  description:
    'Read a source of this run. ref: "context" (the compiled context, paged by after), "message:<id>", "thread:<message_id>", "room:<id>", "room:<id>/messages", "room:<id>/tasks", "task:<id>" (a task of this run\'s context: brief and result, paged by after), "artifact:<id>" (the head revision of a draft listed in this run\'s context) or "artifact:<id>@<rev_no>" (that revision; paged by after). Anything else is not found.',
  inputSchema: {
    type: 'object',
    properties: {
      ref: { type: 'string' },
      after: { type: 'integer', minimum: 0 },
      limit: { type: 'integer', minimum: 1, maximum: 200 },
    },
    required: ['ref'],
  },
  call: ({ db, auth, args }) => bridgeGet(db, auth, GetInput.parse(args)),
};
