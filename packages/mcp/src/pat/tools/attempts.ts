import {
  ClaimTaskInput,
  PatCheckpointInput,
  PatReportInput,
  PatRequestInputInput,
  ReleaseTaskInput,
  RenewLeaseInput,
} from '@koinos/contracts';
import {
  claimTask,
  patCheckpoint,
  patReport,
  patRequestInput,
  releaseTask,
  renewLease,
} from '@koinos/core';
import type { PatTool } from './index.js';

const key = { type: 'string', minLength: 8, maxLength: 100 };
const taskId = { type: 'string', format: 'uuid' };
const attemptNo = { type: 'integer', minimum: 1 };

export const claimTaskTool: PatTool = {
  name: 'claim_task',
  description:
    'Take a task offered to you (or to the person you act for), or an unassigned task that person owns or leads. You hold it under a 10-minute lease; renew it with renew_lease or it is fenced and the task returns to its owner.',
  inputSchema: {
    type: 'object',
    properties: { command_key: key, task_id: taskId },
    required: ['command_key', 'task_id'],
  },
  call: ({ db, auth, args, now }) => claimTask(db, auth, ClaimTaskInput.parse(args), now),
};

export const renewLeaseTool: PatTool = {
  name: 'renew_lease',
  description:
    'Extend your lease on a task by 10 minutes. Fenced once the lease has ended or the attempt is no longer current.',
  inputSchema: {
    type: 'object',
    properties: { command_key: key, task_id: taskId, attempt_no: attemptNo },
    required: ['command_key', 'task_id', 'attempt_no'],
  },
  call: ({ db, auth, args, now }) => renewLease(db, auth, RenewLeaseInput.parse(args), now),
};

export const releaseTaskTool: PatTool = {
  name: 'release_task',
  description: 'Give the task back to its owner. Ends your attempt; the task becomes unassigned.',
  inputSchema: {
    type: 'object',
    properties: {
      command_key: key,
      task_id: taskId,
      attempt_no: attemptNo,
      reason: { type: 'string', maxLength: 1000 },
    },
    required: ['command_key', 'task_id', 'attempt_no'],
  },
  call: ({ db, auth, args, now }) => releaseTask(db, auth, ReleaseTaskInput.parse(args), now),
};

export const patCheckpointTool: PatTool = {
  name: 'checkpoint',
  description:
    'Save your progress on the task you hold so a later attempt can continue from it. Fenced after your lease ends.',
  inputSchema: {
    type: 'object',
    properties: {
      command_key: key,
      task_id: taskId,
      attempt_no: attemptNo,
      completed_steps: { type: 'array', items: { type: 'string' } },
      next_step: { type: 'string' },
      open_questions: { type: 'array', items: { type: 'string' } },
      evidence_refs: { type: 'array', items: { type: 'string' } },
      notes: { type: 'string' },
    },
    required: ['command_key', 'task_id', 'attempt_no', 'completed_steps', 'next_step'],
  },
  call: ({ db, auth, args, now }) => patCheckpoint(db, auth, PatCheckpointInput.parse(args), now),
};

export const patReportTool: PatTool = {
  name: 'report',
  description:
    'Report the result of the task you hold. This ends your attempt; call it once, last.',
  inputSchema: {
    type: 'object',
    properties: {
      command_key: key,
      task_id: taskId,
      attempt_no: attemptNo,
      summary: { type: 'string', maxLength: 4000 },
      outcome: { type: 'string', enum: ['pass', 'fail', 'none'] },
      details: { type: 'string' },
      evidence_refs: { type: 'array', items: { type: 'string' } },
      cited_decision_revision_ids: { type: 'array', items: { type: 'string', format: 'uuid' } },
      answer: { type: 'string', maxLength: 20000 },
    },
    required: ['command_key', 'task_id', 'attempt_no', 'summary'],
  },
  call: ({ db, auth, args, now }) => patReport(db, auth, PatReportInput.parse(args), now),
};

export const patRequestInputTool: PatTool = {
  name: 'request_input',
  description:
    'Ask one person in the task room a question and pause the task until they reply in its thread. Keep renewing your lease while you wait.',
  inputSchema: {
    type: 'object',
    properties: {
      command_key: key,
      task_id: taskId,
      attempt_no: attemptNo,
      person_id: { type: 'string', format: 'uuid' },
      question: { type: 'string' },
    },
    required: ['command_key', 'task_id', 'attempt_no', 'person_id', 'question'],
  },
  call: ({ db, auth, args, now }) =>
    patRequestInput(db, auth, PatRequestInputInput.parse(args), now),
};
