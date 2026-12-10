import { z } from 'zod';
import { CommandKey, IsoTimestamp, PrincipalRef, Uuid } from './common.js';
import { DecisionRevisionStatus } from './states.js';

export const DecisionReleaseScope = z.enum(['room', 'house']);
export type DecisionReleaseScope = z.infer<typeof DecisionReleaseScope>;

/** A cited decision revision that is no longer the approved head (the Stale badge, 10 §4). */
export const StaleBasisDto = z.object({
  decisionId: Uuid,
  key: z.string(),
  revNo: z.number().int().positive(),
  headRevNo: z.number().int().nonnegative(),
});
export type StaleBasisDto = z.infer<typeof StaleBasisDto>;

/** An approved house-scope head shown on the House screen (10 §2). */
export const HouseDecisionHeadDto = z.object({
  decisionId: Uuid,
  roomId: Uuid,
  key: z.string(),
  revNo: z.number().int().positive(),
  value: z.string(),
});
export type HouseDecisionHeadDto = z.infer<typeof HouseDecisionHeadDto>;

/** What the viewer may do with this revision, from the same rule the commands use. */
export const RevisionViewerCan = z.object({
  approve: z.boolean(),
  reject: z.boolean(),
  withdraw: z.boolean(),
});
export type RevisionViewerCan = z.infer<typeof RevisionViewerCan>;

export const DecisionRevisionDto = z.object({
  id: Uuid,
  decisionId: Uuid,
  revNo: z.number().int().positive(),
  value: z.string(),
  rationale: z.string(),
  sourceMessageIds: z.array(Uuid),
  status: DecisionRevisionStatus,
  /** The approved head this revision was proposed on (null when the key had none). */
  supersedesRevisionId: Uuid.nullable(),
  proposedBy: Uuid,
  proposedInRunId: Uuid.nullable(),
  decidedBy: Uuid.nullable(),
  decidedAt: IsoTimestamp.nullable(),
  createdAt: IsoTimestamp,
  /** Present on the decision read models; absent on a command's own response. */
  viewerCan: RevisionViewerCan.optional(),
  /** Who proposed and who decided, for attribution (10 §3); present on the read models. */
  proposer: PrincipalRef.optional(),
  decider: PrincipalRef.nullable().optional(),
});
export type DecisionRevisionDto = z.infer<typeof DecisionRevisionDto>;

export const DecisionViewer = z.object({
  /** Holds `decision_authority` in the decision's room. */
  canApprove: z.boolean(),
  canPropose: z.boolean(),
});
export type DecisionViewer = z.infer<typeof DecisionViewer>;

export const DecisionDto = z.object({
  id: Uuid,
  roomId: Uuid,
  key: z.string(),
  releaseScope: DecisionReleaseScope,
  /** `rev_no` of the approved head; 0 when none is approved yet. */
  headRevNo: z.number().int().nonnegative(),
  head: DecisionRevisionDto.nullable(),
  revisions: z.array(DecisionRevisionDto),
  viewer: DecisionViewer,
});
export type DecisionDto = z.infer<typeof DecisionDto>;

export const DecisionKey = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9][a-z0-9._-]*$/i, 'key may use letters, digits, dot, dash and underscore');

export const ProposeDecisionBody = z.object({
  commandKey: CommandKey,
  key: DecisionKey,
  value: z.string().trim().min(1).max(4000),
  rationale: z.string().max(4000).default(''),
  releaseScope: DecisionReleaseScope.default('room'),
  sourceMessageIds: z.array(Uuid).max(20).default([]),
  /** The approved head the proposer saw; 0 for a new key. */
  expectedHeadRevNo: z.number().int().nonnegative(),
});
export type ProposeDecisionBody = z.infer<typeof ProposeDecisionBody>;

export const DecideBody = z.object({
  commandKey: CommandKey,
  /** The head the decider saw; a different head is `head_moved`. */
  expectedHeadRevNo: z.number().int().nonnegative(),
});
export type DecideBody = z.infer<typeof DecideBody>;

export const RevisionCommandBody = z.object({ commandKey: CommandKey });
export type RevisionCommandBody = z.infer<typeof RevisionCommandBody>;
