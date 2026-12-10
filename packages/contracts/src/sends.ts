import { z } from 'zod';
import { HoldDto } from './holds.js';
import { CommandKey, IsoTimestamp, PrincipalRef, Uuid } from './common.js';
import {
  ActionState,
  ApprovalRetiredReason,
  ApprovalState,
  HoldKind,
  HoldState,
} from './states.js';

/** Jira issue key, such as `CKO-1`. */
export const IssueKey = z.string().regex(/^[A-Z][A-Z0-9_]+-\d+$/, 'issueKey must look like CKO-1');

/** A stored send target: the site comes from the workspace's installation, never from the client. */
export const JiraTarget = z.object({ cloudId: z.string().min(1), issueKey: IssueKey });
export type JiraTarget = z.infer<typeof JiraTarget>;

/** Jira visibility of the comment; `issue` means everyone who can see the issue. */
export const SendAudience = z.object({ issue: z.literal(true) });
export type SendAudience = z.infer<typeof SendAudience>;

export const MAX_DRAFT_CHARS = 200_000;
const Body = z.string().min(1).max(MAX_DRAFT_CHARS);
const IdList = z.array(Uuid).max(200).default([]);

export const ArtifactSummaryDto = z.object({
  id: Uuid,
  roomId: Uuid,
  taskId: Uuid.nullable(),
  title: z.string(),
  headRevNo: z.number().int().positive(),
  createdAt: IsoTimestamp,
});
export type ArtifactSummaryDto = z.infer<typeof ArtifactSummaryDto>;

export const ArtifactRevisionDto = z.object({
  id: Uuid,
  revNo: z.number().int().positive(),
  body: z.string(),
  author: PrincipalRef,
  runId: Uuid.nullable(),
  stale: z.boolean(),
  basedOn: z.array(Uuid),
  /** The `basedOn` revisions that are no longer the approved head (the Stale badge, 10 §4). */
  staleBasis: z.array(
    z.object({
      decisionId: Uuid,
      key: z.string(),
      revNo: z.number().int().positive(),
      headRevNo: z.number().int().nonnegative(),
    }),
  ),
  cites: z.array(Uuid),
  createdAt: IsoTimestamp,
});
export type ArtifactRevisionDto = z.infer<typeof ArtifactRevisionDto>;

export const ApprovalDto = z.object({
  id: Uuid,
  actionId: Uuid,
  publisherId: Uuid,
  artifactRevisionId: Uuid,
  target: JiraTarget,
  audience: SendAudience,
  state: ApprovalState,
  retiredReason: ApprovalRetiredReason.nullable(),
  createdAt: IsoTimestamp,
  endedAt: IsoTimestamp.nullable(),
});
export type ApprovalDto = z.infer<typeof ApprovalDto>;

export const HoldSummaryDto = z.object({
  id: Uuid,
  kind: HoldKind,
  reason: z.string(),
  state: HoldState,
});
export type HoldSummaryDto = z.infer<typeof HoldSummaryDto>;

export const ActionViewer = z.object({
  canApprove: z.boolean(),
  canConfirm: z.boolean(),
  canCancel: z.boolean(),
  canSendAgain: z.boolean(),
  canCheckAgain: z.boolean(),
  /** Holds `editor` in the room and the action is `proposed`. */
  canPlaceHold: z.boolean(),
});
export type ActionViewer = z.infer<typeof ActionViewer>;

export const ActionDto = z.object({
  id: Uuid,
  roomId: Uuid,
  artifactId: Uuid,
  artifactRevisionId: Uuid,
  revNo: z.number().int().positive(),
  connector: z.literal('jira'),
  operation: z.literal('comment.create'),
  target: JiraTarget,
  audience: SendAudience,
  state: ActionState,
  createdBy: Uuid,
  claimedBy: Uuid.nullable(),
  claimedAt: IsoTimestamp.nullable(),
  uncertainSince: IsoTimestamp.nullable(),
  holds: z.array(HoldDto),
  /** The current live approval (active or consumed), if any. */
  approval: ApprovalDto.nullable(),
  /** Every approval of this action, newest first, including retired ones (10 §4.4). */
  approvals: z.array(ApprovalDto),
  receipt: z.record(z.string(), z.unknown()).nullable(),
  discrepancy: z.record(z.string(), z.unknown()).nullable(),
  retryOf: Uuid.nullable(),
  viewer: ActionViewer,
  version: z.number().int().nonnegative(),
  createdAt: IsoTimestamp,
});
export type ActionDto = z.infer<typeof ActionDto>;

export const ArtifactDto = z.object({
  id: Uuid,
  roomId: Uuid,
  taskId: Uuid.nullable(),
  title: z.string(),
  headRevNo: z.number().int().positive(),
  revision: ArtifactRevisionDto,
  actions: z.array(ActionDto),
  createdAt: IsoTimestamp,
});
export type ArtifactDto = z.infer<typeof ArtifactDto>;

export const CreateArtifactBody = z.object({
  commandKey: CommandKey,
  controlGeneration: z.number().int().nonnegative(),
  title: z.string().trim().min(1).max(200),
  body: Body,
  taskId: Uuid.optional(),
  basedOnDecisionRevisionIds: IdList,
  citesPublicationIds: IdList,
});
export type CreateArtifactBody = z.infer<typeof CreateArtifactBody>;

export const SaveDraftBody = z.object({
  commandKey: CommandKey,
  controlGeneration: z.number().int().nonnegative(),
  baseRevNo: z.number().int().positive(),
  body: Body,
  basedOnDecisionRevisionIds: IdList,
  citesPublicationIds: IdList,
});
export type SaveDraftBody = z.infer<typeof SaveDraftBody>;

export const ProposeSendBody = z.object({
  commandKey: CommandKey,
  controlGeneration: z.number().int().nonnegative(),
  connector: z.literal('jira'),
  operation: z.literal('comment.create'),
  target: z.object({ issueKey: IssueKey }),
  audience: SendAudience,
});
export type ProposeSendBody = z.infer<typeof ProposeSendBody>;

/** All three must equal the action's current values (INV-12). */
export const ApproveBody = z.object({
  commandKey: CommandKey,
  artifactRevisionId: Uuid,
  target: JiraTarget,
  audience: SendAudience,
});
export type ApproveBody = z.infer<typeof ApproveBody>;

export const ConfirmBody = z.object({ commandKey: CommandKey, approvalId: Uuid });
export type ConfirmBody = z.infer<typeof ConfirmBody>;

export const CancelActionBody = z.object({ commandKey: CommandKey });
export type CancelActionBody = z.infer<typeof CancelActionBody>;

export const CheckAgainBody = z.object({ commandKey: CommandKey });
export type CheckAgainBody = z.infer<typeof CheckAgainBody>;

/** The person has read that a second comment may appear (D19). */
export const SendAgainBody = z.object({
  commandKey: CommandKey,
  acknowledgeDuplicate: z.literal(true),
});
export type SendAgainBody = z.infer<typeof SendAgainBody>;
