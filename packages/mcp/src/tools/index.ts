import type { Db, RunAuth } from '@koinos/core';
import type { CallId } from '../receipts.js';
import { getTool } from './get.js';
import { checkpointTool } from './checkpoint.js';
import { delegateTool, reportTool } from './delegate.js';
import { replyTool } from './reply.js';

export interface ToolContext {
  db: Db;
  auth: RunAuth;
  args: unknown;
  /** JSON-RPC `id` of the `tools/call`; the idempotency sequence (INV-24). */
  callId: CallId;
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
];

/** `tools/list` for a run: the implemented tools ∩ the run's tool grant (07). */
export function toolsFor(grant: readonly string[]): Tool[] {
  return TOOLS.filter((t) => grant.includes(t.name));
}
