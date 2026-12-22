import type { ConnectorRegistry, Db, RunAuth } from '@koinos/core';
import type { CallId } from '../receipts.js';
import { askTool } from './ask.js';
import { getTool } from './get.js';
import { checkpointTool } from './checkpoint.js';
import { directTaskTool } from './direct-task.js';
import { proposeDecisionTool } from './propose-decision.js';
import { proposeSendTool } from './propose-send.js';
import { proposeSpaceTool } from './propose-space.js';
import { delegateTool, reportTool } from './delegate.js';
import { replyTool } from './reply.js';
import { requestInputTool } from './request-input.js';
import { saveDraftTool } from './save-draft.js';

export interface ToolContext {
  db: Db;
  auth: RunAuth;
  args: unknown;
  /** JSON-RPC `id` of the `tools/call`; the idempotency sequence (INV-24). */
  callId: CallId;
  connectors: ConnectorRegistry;
}

export interface Tool {
  name: string;
  description: string;
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
  call(ctx: ToolContext): Promise<unknown>;
}

/** Append-only registry (11, shared-file rules): each slice registers the tools it implements. */
export const TOOLS: readonly Tool[] = [
  getTool,
  replyTool,
  delegateTool,
  reportTool,
  checkpointTool,
  saveDraftTool,
  proposeSendTool,
  directTaskTool,
  requestInputTool,
  proposeDecisionTool,
  askTool,
  proposeSpaceTool,
];

/** `tools/list` for a run: the implemented tools ∩ the run's tool grant (07). */
export function toolsFor(grant: readonly string[]): Tool[] {
  return TOOLS.filter((t) => grant.includes(t.name));
}
