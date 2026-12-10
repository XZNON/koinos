import { z } from 'zod';
import { ErrorCode } from './errors.js';
import { TaskStatus } from './states.js';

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
export const DelegateInput = z
  .object({
    title: z.string().min(1).max(200),
    brief: z.string().min(1).max(MCP_BODY_MAX),
    expected_result: z.string().min(1).max(4_000),
    kind: z.enum(['work', 'verify']),
    assignee_id: z.string().uuid(),
    reviewer_id: z.string().uuid().optional(),
    completion_requires: z
      .array(z.enum(['work', 'artifact_approval', 'external_receipt']))
      .min(1)
      .optional(),
    depends_on: z.array(z.string().uuid()).max(20).optional(),
    tool_grant: z.array(z.string().min(1).max(40)).max(20).optional(),
  })
  .strict();
export type DelegateInput = z.infer<typeof DelegateInput>;

/** `status` is the task's status after the acceptance check (07 `delegate`). */
export const DelegateOutput = z.object({
  task_id: z.string().uuid(),
  status: TaskStatus,
  depth: z.number().int().min(0).max(2),
});
export type DelegateOutput = z.infer<typeof DelegateOutput>;

export const ReportInput = z
  .object({
    summary: z.string().min(1).max(4_000),
    outcome: z.enum(['pass', 'fail', 'none']).optional(),
    details: z.string().max(20_000).optional(),
    evidence_refs: z.array(z.string().max(500)).max(20).default([]),
    cited_decision_revision_ids: z.array(z.string().uuid()).max(20).default([]),
  })
  .strict();
export type ReportInput = z.infer<typeof ReportInput>;

export const ReportOutput = z.object({ task_status: TaskStatus });
export type ReportOutput = z.infer<typeof ReportOutput>;

/** 07 `checkpoint`: the agent's progress note for the next attempt; the serialized value is at most 32 KB. */
export const CHECKPOINT_MAX_BYTES = 32 * 1024;
export const CheckpointInput = z
  .object({
    completed_steps: z.array(z.string().max(1_000)).max(50),
    next_step: z.string().max(2_000),
    open_questions: z.array(z.string().max(1_000)).max(50).default([]),
    evidence_refs: z.array(z.string().max(500)).max(50).default([]),
    notes: z.string().max(8_000).optional(),
  })
  .strict()
  .refine((v) => Buffer.byteLength(JSON.stringify(v), 'utf8') <= CHECKPOINT_MAX_BYTES, {
    message: 'The checkpoint is larger than 32 KB',
  });
export type CheckpointInput = z.infer<typeof CheckpointInput>;

export const CheckpointOutput = z.object({ saved_at: z.string() });
export type CheckpointOutput = z.infer<typeof CheckpointOutput>;

export const IMPLEMENTED_TOOLS = ['get', 'reply', 'delegate', 'report', 'checkpoint'] as const;
