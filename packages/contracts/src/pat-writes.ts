import { z } from 'zod';
import { Uuid } from './common.js';
import { DelegateInput, ProposeSendInput, SaveDraftInput } from './mcp.js';
import { PatCommandKey } from './pat.js';

/**
 * PAT `save_draft` (07): the run form plus a `command_key`, the `room_id` of a new draft and the
 * room's `control_generation` (INV-22). A PAT has no run, so no audience room and no manifest.
 */
export const PatSaveDraftInput = z
  .object({
    command_key: PatCommandKey,
    room_id: Uuid.optional(),
    control_generation: z.number().int().min(0),
    ...SaveDraftInput.shape,
  })
  .strict();
export type PatSaveDraftInput = z.infer<typeof PatSaveDraftInput>;

/** PAT `propose_send` (07): proposes only; there is no PAT approve or confirm (INV-12). */
export const PatProposeSendInput = z
  .object({
    command_key: PatCommandKey,
    control_generation: z.number().int().min(0),
    ...ProposeSendInput.shape,
  })
  .strict();
export type PatProposeSendInput = z.infer<typeof PatProposeSendInput>;

/** PAT `delegate` (07): from a task the agent holds, fenced on `attempt_no` and the lease. */
export const PatDelegateInput = z
  .object({
    command_key: PatCommandKey,
    task_id: Uuid,
    attempt_no: z.number().int().min(1),
    ...DelegateInput.shape,
  })
  .strict();
export type PatDelegateInput = z.infer<typeof PatDelegateInput>;
