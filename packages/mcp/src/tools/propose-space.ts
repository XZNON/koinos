import { ProposeSpaceInput } from '@koinos/contracts';
import { bridgeProposeSpace } from '@koinos/core';
import type { Tool } from './index.js';

export const SPACE_ROOM_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'purpose'],
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 100 },
    purpose: {
      type: 'string',
      minLength: 1,
      maxLength: 200,
      description: 'One line: what the room is for.',
    },
    members: {
      type: 'array',
      maxItems: 20,
      items: { type: 'string', maxLength: 100 },
      description: 'People to add, by display name exactly as shown in this room.',
    },
    lead: {
      type: 'string',
      maxLength: 100,
      description: 'One of members; default: the person who creates the room.',
    },
    agents: {
      type: 'array',
      maxItems: 3,
      items: { type: 'string', maxLength: 100 },
      description:
        'Existing agents of this room to add. Every new room always gets its own room master.',
    },
  },
} as const;

export const SPACE_PROPERTIES = {
  house_name: {
    type: 'string',
    minLength: 1,
    maxLength: 100,
    description: 'Name of a NEW House. Omit to add the rooms to the House of this room.',
  },
  rooms: { type: 'array', minItems: 1, maxItems: 8, items: SPACE_ROOM_SCHEMA },
} as const;

export const proposeSpaceTool: Tool = {
  name: 'propose_space',
  description:
    'Propose a new House and/or rooms (name, one-line purpose, people, agents). Depending on the workspace setting the rooms are created at once, or wait for a person who may create them to approve. Check the returned state: only "approved" means they exist.',
  inputSchema: { type: 'object', properties: SPACE_PROPERTIES, required: ['rooms'] },
  call: ({ db, auth, args, callId }) =>
    bridgeProposeSpace(db, auth, ProposeSpaceInput.parse(args), callId),
};
