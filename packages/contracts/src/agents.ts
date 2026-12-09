import { z } from 'zod';
import { AgentKind } from './states.js';

/** Tool names of 07; a definition grant lists a subset. */
export const TOOL_NAMES = [
  'get',
  'reply',
  'save_draft',
  'propose_decision',
  'delegate',
  'ask',
  'request_input',
  'checkpoint',
  'report',
  'propose_send',
  'direct_task',
] as const;
export const ToolName = z.enum(TOOL_NAMES);
export type ToolName = z.infer<typeof ToolName>;

/** One `config/agents/*.yaml` file: the template of a versioned `agent_definition` (V1-15). */
export const AgentDefinitionFile = z
  .object({
    key: z.string().min(1),
    kind: AgentKind,
    display_name: z.string().min(1),
    team: z.string().optional(),
    accepts: z.array(z.string()).default([]),
    model_route: z.string().min(1),
    tool_grant: z.array(ToolName).min(1),
    system_prompt: z.string().min(1),
    direction: z.string().default(''),
  })
  .strict();
export type AgentDefinitionFile = z.infer<typeof AgentDefinitionFile>;
