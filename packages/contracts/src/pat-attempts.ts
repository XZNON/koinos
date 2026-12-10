import { z } from 'zod';
import { CHECKPOINT_MAX_BYTES, ReportInput, RequestInputInput } from './mcp.js';
import { PatCommandKey } from './pat.js';
import { Uuid } from './common.js';

/** D23, DN-7: the work lease is fixed at 10 minutes; there is no knob. */
export const LEASE_MINUTES = 10;

const attemptFields = {
  command_key: PatCommandKey,
  task_id: Uuid,
  attempt_no: z.number().int().min(1),
};

/** 07 `claim_task` (PAT): the person's agent takes an offered or unassigned task under a lease. */
export const ClaimTaskInput = z.object({ command_key: PatCommandKey, task_id: Uuid }).strict();
export type ClaimTaskInput = z.infer<typeof ClaimTaskInput>;

export const ClaimTaskOutput = z.object({
  attempt_no: z.number().int(),
  lease_expires_at: z.string(),
  task: z.object({
    title: z.string(),
    brief: z.string(),
    expected_result: z.string(),
    completion_requires: z.array(z.string()),
  }),
  checkpoint: z.record(z.string(), z.unknown()),
});
export type ClaimTaskOutput = z.infer<typeof ClaimTaskOutput>;

export const RenewLeaseInput = z.object(attemptFields).strict();
export type RenewLeaseInput = z.infer<typeof RenewLeaseInput>;
export const RenewLeaseOutput = z.object({ lease_expires_at: z.string() });
export type RenewLeaseOutput = z.infer<typeof RenewLeaseOutput>;

export const ReleaseTaskInput = z
  .object({ ...attemptFields, reason: z.string().max(1_000).optional() })
  .strict();
export type ReleaseTaskInput = z.infer<typeof ReleaseTaskInput>;
export const ReleaseTaskOutput = z.object({ task_status: z.literal('unassigned') });
export type ReleaseTaskOutput = z.infer<typeof ReleaseTaskOutput>;

/** PAT `checkpoint`: the run form plus the task and attempt it names and a command key. */
export const PatCheckpointInput = z
  .object({
    ...attemptFields,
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
export type PatCheckpointInput = z.infer<typeof PatCheckpointInput>;

export const PatReportInput = z.object({ ...attemptFields, ...ReportInput.shape }).strict();
export type PatReportInput = z.infer<typeof PatReportInput>;

export const PatRequestInputInput = z
  .object({ ...attemptFields, ...RequestInputInput.shape })
  .strict();
export type PatRequestInputInput = z.infer<typeof PatRequestInputInput>;
