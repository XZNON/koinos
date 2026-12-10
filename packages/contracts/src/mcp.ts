import { z } from 'zod';
import { ErrorCode } from './errors.js';

/** MCP tool schemas (07): snake_case, unknown fields rejected. Run-token forms. */
export const MCP_BODY_MAX = 20_000;

export const GetInput = z
  .object({
    ref: z.string().min(1).max(200),
    after: z.number().int().min(0).optional(),
    limit: z.number().int().min(1).max(200).optional(),
  })
  .strict();
export type GetInput = z.infer<typeof GetInput>;

export const GetOutput = z.object({
  ref: z.string(),
  kind: z.string(),
  revision: z.number().int().nullable(),
  markdown: z.string(),
  items: z.array(z.object({ ref: z.string(), title: z.string() })).optional(),
  next_after: z.number().int().optional(),
});
export type GetOutput = z.infer<typeof GetOutput>;

export const ReplyInput = z.object({ body: z.string().min(1).max(MCP_BODY_MAX) }).strict();
export type ReplyInput = z.infer<typeof ReplyInput>;

export const ReplyOutput = z.object({ message_id: z.string().uuid(), seq: z.number().int() });
export type ReplyOutput = z.infer<typeof ReplyOutput>;

/** `structuredContent.error` of a failed tool call. */
export const McpToolError = z.object({ code: ErrorCode, message: z.string() });
export type McpToolError = z.infer<typeof McpToolError>;

/** Tools the bridge implements so far (07); `tools/list` is this set ∩ the run's grant. */
export const IMPLEMENTED_TOOLS = ['get', 'reply'] as const;
