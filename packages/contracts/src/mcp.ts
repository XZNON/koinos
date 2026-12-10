import { z } from 'zod';
import { ErrorCode } from './errors.js';
import { IssueKey, MAX_DRAFT_CHARS } from './sends.js';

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
export const IMPLEMENTED_TOOLS = ['get', 'reply', 'save_draft', 'propose_send'] as const;

const IdList = z.array(z.string().uuid()).max(200).default([]);

/** `save_draft` (07): a new artifact when `artifact_id` is absent (`base_rev_no` 0), else the next revision. */
export const SaveDraftInput = z
  .object({
    artifact_id: z.string().uuid().optional(),
    title: z.string().trim().min(1).max(200).optional(),
    base_rev_no: z.number().int().min(0),
    body: z.string().min(1).max(MAX_DRAFT_CHARS),
    based_on_decision_revision_ids: IdList,
    cites_publication_ids: IdList,
  })
  .strict();
export type SaveDraftInput = z.infer<typeof SaveDraftInput>;

export const SaveDraftOutput = z.object({
  artifact_id: z.string().uuid(),
  rev_no: z.number().int(),
  stale: z.boolean(),
});
export type SaveDraftOutput = z.infer<typeof SaveDraftOutput>;

/** `propose_send` (07): proposes only; approval and confirmation are for a person (INV-12). */
export const ProposeSendInput = z
  .object({
    artifact_id: z.string().uuid(),
    issue_key: IssueKey,
    audience: z
      .object({ issue: z.literal(true) })
      .strict()
      .optional(),
  })
  .strict();
export type ProposeSendInput = z.infer<typeof ProposeSendInput>;

export const ProposeSendOutput = z.object({
  action_id: z.string().uuid(),
  state: z.literal('proposed'),
  holds: z.array(z.object({ kind: z.string(), reason: z.string() })),
});
export type ProposeSendOutput = z.infer<typeof ProposeSendOutput>;
