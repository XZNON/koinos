import {
  PatAskInput,
  PatDelegateInput,
  PatProposeDecisionInput,
  PatProposeSendInput,
  PatSaveDraftInput,
} from '@koinos/contracts';
import {
  patAsk,
  patDelegate,
  patProposeDecision,
  patProposeSend,
  patSaveDraft,
} from '@koinos/core';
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
      helper: {
        type: 'object',
        description: 'A new helper for this task only. Give its name and what it should do; nothing else.',
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 40 },
          duty: { type: 'string', minLength: 1, maxLength: 2000 },
        },
        required: ['name', 'duty'],
        additionalProperties: false,
      },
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
    ],
  },
  call: ({ db, auth, args, now }) => patDelegate(db, auth, PatDelegateInput.parse(args), now),
};

export const patProposeDecisionTool: PatTool = {
  name: 'propose_decision',
  description:
    'Propose a decision in a room the person you act for can post in (a new key with expected_head_rev_no 0, or the next revision). A person with the decision authority approves it; nothing changes until then.',
  inputSchema: {
    type: 'object',
    properties: {
      command_key: key,
      room_id: id,
      key: { type: 'string', maxLength: 120 },
      value: { type: 'string', minLength: 1, maxLength: 4000 },
      rationale: { type: 'string', maxLength: 4000 },
      source_message_ids: { type: 'array', items: { type: 'string' } },
      expected_head_rev_no: { type: 'integer', minimum: 0 },
    },
    required: ['command_key', 'room_id', 'key', 'value', 'expected_head_rev_no'],
  },
  call: ({ db, auth, args }) => patProposeDecision(db, auth, PatProposeDecisionInput.parse(args)),
};

export const patAskTool: PatTool = {
  name: 'ask',
  description:
    "From a task you hold, ask another room's agent a question. The answer comes back only if that room's disclosure owner releases it. Fenced after your lease ends.",
  inputSchema: {
    type: 'object',
    properties: {
      command_key: key,
      task_id: id,
      attempt_no: { type: 'integer', minimum: 1 },
      room_id: id,
      question: { type: 'string', maxLength: 4000 },
      agent_id: id,
    },
    required: ['command_key', 'task_id', 'attempt_no', 'room_id', 'question'],
  },
  call: ({ db, auth, args, now }) => patAsk(db, auth, PatAskInput.parse(args), now),
};
