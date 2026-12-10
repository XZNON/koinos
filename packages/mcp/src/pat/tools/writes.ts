import { PatDelegateInput, PatProposeSendInput, PatSaveDraftInput } from '@koinos/contracts';
import { patDelegate, patProposeSend, patSaveDraft } from '@koinos/core';
import type { PatTool } from './index.js';

const key = { type: 'string', minLength: 8, maxLength: 100 };
const id = { type: 'string', format: 'uuid' };

export const patSaveDraftTool: PatTool = {
  name: 'save_draft',
  description:
    'Save a Markdown draft in a room (a new draft with room_id, a title and base_rev_no 0, or the next revision of artifact_id). The person you act for must control the room: pass its control_generation. The draft is labelled as yours; saving never sends anything.',
  inputSchema: {
    type: 'object',
    properties: {
      command_key: key,
      room_id: id,
      artifact_id: id,
      control_generation: { type: 'integer', minimum: 0 },
      title: { type: 'string', maxLength: 200 },
      base_rev_no: { type: 'integer', minimum: 0 },
      body: { type: 'string', minLength: 1 },
      based_on_decision_revision_ids: { type: 'array', items: { type: 'string' } },
      cites_publication_ids: { type: 'array', items: { type: 'string' } },
    },
    required: ['command_key', 'control_generation', 'base_rev_no', 'body'],
  },
  call: ({ db, auth, args }) => patSaveDraft(db, auth, PatSaveDraftInput.parse(args)),
};

export const patProposeSendTool: PatTool = {
  name: 'propose_send',
  description:
    'Propose posting a draft as a comment on a Jira issue. This only proposes: a person with the publisher role must approve it and confirm it in Jira. You cannot approve or confirm.',
  inputSchema: {
    type: 'object',
    properties: {
      command_key: key,
      artifact_id: id,
      control_generation: { type: 'integer', minimum: 0 },
      issue_key: { type: 'string', description: 'For example CKO-1' },
    },
    required: ['command_key', 'artifact_id', 'control_generation', 'issue_key'],
  },
  call: ({ db, auth, args, connectors }) =>
    patProposeSend(db, auth, connectors, PatProposeSendInput.parse(args)),
};

export const patDelegateTool: PatTool = {
  name: 'delegate',
  description:
    'From a task you hold, hand a piece of work (kind "work") or a check (kind "verify") to another agent or a person of its room. The child never gets more authority than you have. Fenced after your lease ends.',
  inputSchema: {
    type: 'object',
    properties: {
      command_key: key,
      task_id: id,
      attempt_no: { type: 'integer', minimum: 1 },
      title: { type: 'string', maxLength: 200 },
      brief: { type: 'string' },
      expected_result: { type: 'string' },
      kind: { type: 'string', enum: ['work', 'verify'] },
      assignee_id: id,
      reviewer_id: id,
      completion_requires: { type: 'array', items: { type: 'string' } },
      depends_on: { type: 'array', items: id },
      tool_grant: { type: 'array', items: { type: 'string' } },
    },
    required: [
      'command_key',
      'task_id',
      'attempt_no',
      'title',
      'brief',
      'expected_result',
      'kind',
      'assignee_id',
    ],
  },
  call: ({ db, auth, args, now }) => patDelegate(db, auth, PatDelegateInput.parse(args), now),
};
