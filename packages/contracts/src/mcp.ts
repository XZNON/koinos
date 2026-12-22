import { z } from 'zod';
import { DecisionKey } from './decisions.js';
import { ErrorCode } from './errors.js';
import { IssueKey, MAX_DRAFT_CHARS } from './sends.js';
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
export const IMPLEMENTED_TOOLS = [
  'get',
  'reply',
  'delegate',
  'report',
  'save_draft',
  'propose_send',
  'checkpoint',
  'propose_decision',
  'ask',
  'propose_space',
] as const;

/** `ask` (07): a question to another room's agent; the answer comes back only as a released publication. */
export const AskInput = z
  .object({
    room_id: z.string().uuid(),
    question: z.string().trim().min(1).max(4_000),
    agent_id: z.string().uuid().optional(),
  })
  .strict();
export type AskInput = z.infer<typeof AskInput>;

export const AskOutput = z.object({ task_id: z.string().uuid(), status: TaskStatus });
export type AskOutput = z.infer<typeof AskOutput>;

/** `propose_decision` (07): proposes a revision of a decision key in the run's room; only a person with the authority approves. */
export const ProposeDecisionInput = z
  .object({
    key: DecisionKey,
    value: z.string().trim().min(1).max(4000),
    rationale: z.string().max(4000).default(''),
    source_message_ids: z.array(z.string().uuid()).max(20).default([]),
    /** The approved head the run saw; 0 for a new key. */
    expected_head_rev_no: z.number().int().min(0),
  })
  .strict();
export type ProposeDecisionInput = z.infer<typeof ProposeDecisionInput>;

export const ProposeDecisionOutput = z.object({
  revision_id: z.string().uuid(),
  decision_id: z.string().uuid(),
  rev_no: z.number().int(),
  status: z.literal('proposed'),
});
export type ProposeDecisionOutput = z.infer<typeof ProposeDecisionOutput>;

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
/** A helper's `name` and `duty` are the only fields a model or a person writes (INV-31); any other field is refused. */
export const HelperInput = z
  .object({ name: z.string().trim().min(1).max(40), duty: z.string().trim().min(1).max(2_000) })
  .strict();
export type HelperInput = z.infer<typeof HelperInput>;

export const DelegateFields = z
  .object({
    title: z.string().min(1).max(200),
    brief: z.string().min(1).max(MCP_BODY_MAX),
    expected_result: z.string().min(1).max(4_000),
    kind: z.enum(['work', 'verify']),
    assignee_id: z.string().uuid().optional(),
    /** S16 (D24): a new task-scoped helper. The model writes only these two fields; code sets the rest (INV-31). */
    helper: HelperInput.optional(),
    reviewer_id: z.string().uuid().optional(),
    completion_requires: z
      .array(z.enum(['work', 'artifact_approval', 'external_receipt']))
      .min(1)
      .optional(),
    depends_on: z.array(z.string().uuid()).max(20).optional(),
    tool_grant: z.array(z.string().min(1).max(40)).max(20).optional(),
  })
  .strict();

export const exactlyOne = (v: { assignee_id?: string | undefined; helper?: unknown }): boolean =>
  (v.assignee_id === undefined) !== (v.helper === undefined);
export const EXACTLY_ONE = { message: 'Give exactly one of assignee_id and helper' };
export const DelegateInput = DelegateFields.refine(exactlyOne, EXACTLY_ONE);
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
    /** Required for an `ask` task (07): the answer becomes a pending publication for release. */
    answer: z.string().trim().min(1).max(20_000).optional(),
  })
  .strict();
export type ReportInput = z.infer<typeof ReportInput>;

export const ReportOutput = z.object({
  task_status: TaskStatus,
  /** Set for an `ask` task: the pending publication. Not released until the disclosure owner decides. */
  publication_id: z.string().uuid().optional(),
});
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

/** 07 `request_input`: ask one person a question and wait for the reply in its thread. */
export const RequestInputInput = z
  .object({
    person_id: z.string().uuid(),
    question: z.string().trim().min(1).max(20_000),
  })
  .strict();
export type RequestInputInput = z.infer<typeof RequestInputInput>;

export const RequestInputOutput = z.object({ message_id: z.string().uuid() });
export type RequestInputOutput = z.infer<typeof RequestInputOutput>;

/** 07 `direct_task`: the room master stops or restarts a task of its room. */
export const DirectTaskInput = z
  .object({
    task_id: z.string().uuid(),
    action: z.enum(['stop', 'restart']),
    attempt_no: z.number().int().positive().optional(),
    direction: z.string().trim().min(1).max(2_000).optional(),
  })
  .strict()
  .refine((v) => v.action !== 'stop' || v.attempt_no !== undefined, {
    message: 'stop needs the attempt_no you saw',
    path: ['attempt_no'],
  });
export type DirectTaskInput = z.infer<typeof DirectTaskInput>;

export const DirectTaskOutput = z.object({
  task_status: TaskStatus,
  attempt_no: z.number().int(),
  attempt_state: z.string(),
});
export type DirectTaskOutput = z.infer<typeof DirectTaskOutput>;
