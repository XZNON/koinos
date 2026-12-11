import { DelegateInput, ReportInput } from '@koinos/contracts';
import { bridgeDelegate, bridgeReport } from '@koinos/core';
import type { Tool } from './index.js';

export const delegateTool: Tool = {
  name: 'delegate',
  description:
    'Hand a piece of work (kind "work") or a check (kind "verify") to another agent or a person of this room (assignee_id), or to a new helper that exists only for this task (helper: its name and what it should do; give exactly one of the two). The child never gets more authority than you have. Returns the task ID and its status.',
  inputSchema: {
    type: 'object',
    properties: {
      title: { type: 'string', maxLength: 200 },
      brief: { type: 'string' },
      expected_result: { type: 'string' },
      kind: { type: 'string', enum: ['work', 'verify'] },
      assignee_id: { type: 'string', format: 'uuid' },
      helper: {
        type: 'object',
        description:
          'A new helper for this task only. Give its name and what it should do; nothing else.',
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 40 },
          duty: { type: 'string', minLength: 1, maxLength: 2000 },
        },
        required: ['name', 'duty'],
        additionalProperties: false,
      },
      reviewer_id: { type: 'string', format: 'uuid' },
      completion_requires: { type: 'array', items: { type: 'string' } },
      depends_on: { type: 'array', items: { type: 'string', format: 'uuid' } },
      tool_grant: { type: 'array', items: { type: 'string' } },
    },
    required: ['title', 'brief', 'expected_result', 'kind'],
  },
  call: ({ db, auth, args, callId }) => bridgeDelegate(db, auth, DelegateInput.parse(args), callId),
};

export const reportTool: Tool = {
  name: 'report',
  description:
    'Report the result of the task you are working on. This ends your attempt; call it once, last.',
  inputSchema: {
    type: 'object',
    properties: {
      summary: { type: 'string', maxLength: 4000 },
      outcome: { type: 'string', enum: ['pass', 'fail', 'none'] },
      details: { type: 'string' },
      evidence_refs: { type: 'array', items: { type: 'string' } },
      cited_decision_revision_ids: { type: 'array', items: { type: 'string', format: 'uuid' } },
      answer: {
        type: 'string',
        maxLength: 20000,
        description: 'Required for an ask task: the answer for release',
      },
    },
    required: ['summary'],
  },
  call: ({ db, auth, args, callId }) => bridgeReport(db, auth, ReportInput.parse(args), callId),
};
