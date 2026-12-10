import { DirectTaskInput } from '@koinos/contracts';
import { bridgeDirectTask } from '@koinos/core';
import type { Tool } from './index.js';

export const directTaskTool: Tool = {
  name: 'direct_task',
  description:
    'As room master, stop the current attempt of a task in this room, or restart a recovering task with a direction. It cannot cancel, fail or reassign.',
  inputSchema: {
    type: 'object',
    properties: {
      task_id: { type: 'string', format: 'uuid' },
      action: { type: 'string', enum: ['stop', 'restart'] },
      attempt_no: {
        type: 'integer',
        description: 'stop: required, the attempt you saw; a newer attempt is fenced',
      },
      direction: { type: 'string', description: 'restart: guidance for the next attempt' },
    },
    required: ['task_id', 'action'],
  },
  call: ({ db, auth, args, callId }) =>
    bridgeDirectTask(db, auth, DirectTaskInput.parse(args), callId),
};
