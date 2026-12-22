import { PatProposeSpaceInput } from '@koinos/contracts';
import { patProposeSpace } from '@koinos/core';
import { SPACE_PROPERTIES } from '../../tools/propose-space.js';
import type { PatTool } from './index.js';

export const patProposeSpaceTool: PatTool = {
  name: 'propose_space',
  description:
    'Propose a new House and/or rooms from a room the person you act for can post in. Depending on the workspace setting the rooms are created at once in the person\'s name, or wait for a person who may create them to approve. Check the returned state: only "approved" means they exist.',
  inputSchema: {
    type: 'object',
    properties: {
      command_key: { type: 'string', minLength: 8, maxLength: 100 },
      room_id: { type: 'string', format: 'uuid' },
      ...SPACE_PROPERTIES,
    },
    required: ['command_key', 'room_id', 'rooms'],
  },
  call: ({ db, auth, args }) => patProposeSpace(db, auth, PatProposeSpaceInput.parse(args)),
};
