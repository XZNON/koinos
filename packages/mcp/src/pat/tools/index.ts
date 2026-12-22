import { PatGetInput, PatReplyInput } from '@koinos/contracts';
import { patGet, patReply, type ConnectorRegistry, type Db, type PatAuth } from '@koinos/core';
import {
  claimTaskTool,
  patCheckpointTool,
  patReportTool,
  patRequestInputTool,
  releaseTaskTool,
  renewLeaseTool,
} from './attempts.js';
import { patProposeSpaceTool } from './spaces.js';
import {
  patAskTool,
  patDelegateTool,
  patProposeDecisionTool,
  patProposeSendTool,
  patSaveDraftTool,
} from './writes.js';

export interface PatToolContext {
  db: Db;
  auth: PatAuth;
  args: unknown;
  /** The call time; lease code compares against it, never SQL now() (INV-21). */
  now: Date;
  connectors: ConnectorRegistry;
}

export interface PatTool {
  name: string;
  description: string;
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
  call(ctx: PatToolContext): Promise<unknown>;
}

const getTool: PatTool = {
  name: 'get',
  description:
    'Read what the person you act for may read. ref: "rooms", "tasks:mine", "inbox", "room:<id>", "room:<id>/messages", "room:<id>/tasks", "message:<id>", "thread:<message_id>" or "task:<id>". Anything else is not found.',
  inputSchema: {
    type: 'object',
    properties: {
      ref: { type: 'string' },
      after: { type: 'integer', minimum: 0 },
      limit: { type: 'integer', minimum: 1, maximum: 200 },
    },
    required: ['ref'],
  },
  call: ({ db, auth, args }) => patGet(db, auth, PatGetInput.parse(args)),
};

const replyTool: PatTool = {
  name: 'reply',
  description:
    'Post a message in a room the person you act for may write to. command_key: a fresh unique string (8-100 characters) per intended message.',
  inputSchema: {
    type: 'object',
    properties: {
      command_key: { type: 'string', minLength: 8, maxLength: 100 },
      room_id: { type: 'string', format: 'uuid' },
      body: { type: 'string', minLength: 1, maxLength: 20000 },
      reply_to_id: { type: 'string', format: 'uuid' },
      thread_root_id: { type: 'string', format: 'uuid' },
    },
    required: ['command_key', 'room_id', 'body'],
  },
  call: ({ db, auth, args }) => patReply(db, auth, PatReplyInput.parse(args)),
};

/** Append-only registry of the PAT tools (07 Tool availability): S11b and S11c add theirs. */
export const PAT_TOOLS: readonly PatTool[] = [
  getTool,
  replyTool,
  claimTaskTool,
  renewLeaseTool,
  releaseTaskTool,
  patCheckpointTool,
  patReportTool,
  patRequestInputTool,
  patSaveDraftTool,
  patProposeSendTool,
  patDelegateTool,
  patProposeDecisionTool,
  patAskTool,
  patProposeSpaceTool,
];
