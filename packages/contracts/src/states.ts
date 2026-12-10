import { z } from 'zod';

/**
 * Every state, kind, role and level enum of 04 (CHECK lists) and 05 (state tables).
 * `states.test.ts` compares each one with the CHECK list in `0001_schema.sql`.
 * A later migration that changes a CHECK list changes the enum in the same PR.
 */

// Identity and access
export const WorkspaceOrigin = z.enum(['standalone', 'forge']);
export type WorkspaceOrigin = z.infer<typeof WorkspaceOrigin>;

export const PrincipalKind = z.enum(['user', 'agent', 'external_agent', 'system']);
export type PrincipalKind = z.infer<typeof PrincipalKind>;

export const PrincipalStatus = z.enum(['active', 'suspended', 'removed']);
export type PrincipalStatus = z.infer<typeof PrincipalStatus>;

export const InvitationKind = z.enum(['member', 'password_reset', 'account_link']);
export type InvitationKind = z.infer<typeof InvitationKind>;

export const InvitationState = z.enum(['pending', 'accepted', 'revoked', 'expired']);
export type InvitationState = z.infer<typeof InvitationState>;

/** House grant level; also `invitation.house_level`. */
export const HouseLevel = z.enum(['full', 'explicit']);
export type HouseLevel = z.infer<typeof HouseLevel>;

// Places
export const RoomKind = z.enum(['home', 'room', 'private', 'workroom']);
export type RoomKind = z.infer<typeof RoomKind>;

export const RoomStatus = z.enum(['active', 'archived']);
export type RoomStatus = z.infer<typeof RoomStatus>;

/** `room_member.access`. */
export const RoomAccess = z.enum(['direct', 'ask_only']);
export type RoomAccess = z.infer<typeof RoomAccess>;

/** Elements of `room_member.roles`. */
export const RoomRole = z.enum([
  'publisher',
  'editor',
  'backup_reviewer',
  'disclosure_owner',
  'decision_authority',
  'override_stale',
]);
export type RoomRole = z.infer<typeof RoomRole>;

export const AgentKind = z.enum(['room_master', 'specialist', 'personal']);
export type AgentKind = z.infer<typeof AgentKind>;

export const AgentStatus = z.enum(['ready', 'suspended', 'retired']);
export type AgentStatus = z.infer<typeof AgentStatus>;

// Conversation and notifications
export const ReplyRequestState = z.enum([
  'queued',
  'running',
  'answered',
  'declined',
  'failed',
  'cancelled',
]);
export type ReplyRequestState = z.infer<typeof ReplyRequestState>;

export const NotificationState = z.enum(['created', 'seen', 'resolved', 'expired']);
export type NotificationState = z.infer<typeof NotificationState>;

/** P0 (pinned, never expires) to P3. `notification.priority`. */
export const NOTIFICATION_PRIORITIES = [0, 1, 2, 3] as const;
export const NotificationPriority = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
  z.literal(3),
]);
export type NotificationPriority = z.infer<typeof NotificationPriority>;

// Tasks, attempts and runs (05 Task, Attempt, Run)
export const TaskKind = z.enum(['work', 'verify', 'ask']);
export type TaskKind = z.infer<typeof TaskKind>;

export const TaskStatus = z.enum([
  'offered',
  'unassigned',
  'active',
  'waiting',
  'recovering',
  'review',
  'done',
  'cancelled',
  'failed',
]);
export type TaskStatus = z.infer<typeof TaskStatus>;

/** Terminal task states (bold in 05). */
export const TERMINAL_TASK_STATUSES = [
  'done',
  'cancelled',
  'failed',
] as const satisfies readonly TaskStatus[];

export const TaskWaitingKind = z.enum(['input', 'dependency']);
export type TaskWaitingKind = z.infer<typeof TaskWaitingKind>;

export const TaskOutcome = z.enum(['pass', 'fail', 'none']);
export type TaskOutcome = z.infer<typeof TaskOutcome>;

/** Elements of `task.completion_requires`. */
export const CompletionRequirement = z.enum(['work', 'artifact_approval', 'external_receipt']);
export type CompletionRequirement = z.infer<typeof CompletionRequirement>;

export const AttemptExecutorKind = z.enum(['internal', 'external']);
export type AttemptExecutorKind = z.infer<typeof AttemptExecutorKind>;

export const AttemptState = z.enum(['starting', 'running', 'stopping', 'unresolved', 'ended']);
export type AttemptState = z.infer<typeof AttemptState>;

export const AttemptOutcome = z.enum([
  'completed',
  'failed',
  'stopped',
  'fenced',
  'released',
  'cancelled',
]);
export type AttemptOutcome = z.infer<typeof AttemptOutcome>;

export const RunState = z.enum([
  'queued',
  'starting',
  'running',
  'paused_provider',
  'completed',
  'failed',
  'stopped',
]);
export type RunState = z.infer<typeof RunState>;

/** `run.error` values (05 Attempt, run outcomes). */
export const RunError = z.enum([
  'no_result',
  'nonzero_exit',
  'start_timeout',
  'context_overflow',
  'wall_clock',
  'budget',
  'stream_error',
  'worker_restart',
  'superseded',
  'provider_unavailable',
  'spend_ceiling_reached',
  'installation_revoked',
  'kill_switch',
]);
export type RunError = z.infer<typeof RunError>;

// Decisions and releases
export const ReleaseScope = z.enum(['room', 'house']);
export type ReleaseScope = z.infer<typeof ReleaseScope>;

export const DecisionRevisionStatus = z.enum([
  'proposed',
  'approved',
  'superseded',
  'rejected',
  'withdrawn',
]);
export type DecisionRevisionStatus = z.infer<typeof DecisionRevisionStatus>;

export const PublicationState = z.enum([
  'pending',
  'released',
  'source_updated',
  'superseded',
  'rejected',
  'withdrawn',
]);
export type PublicationState = z.infer<typeof PublicationState>;

// Sends, holds, approvals and handoffs
export const ActionConnector = z.enum(['jira']);
export type ActionConnector = z.infer<typeof ActionConnector>;

export const ActionOperation = z.enum(['comment.create']);
export type ActionOperation = z.infer<typeof ActionOperation>;

export const ActionState = z.enum([
  'proposed',
  'dispatching',
  'posted',
  'failed',
  'unknown',
  'retried',
  'cancelled',
]);
export type ActionState = z.infer<typeof ActionState>;

export const HoldKind = z.enum(['editorial', 'clearance', 'stale']);
export type HoldKind = z.infer<typeof HoldKind>;

export const HoldState = z.enum(['active', 'cleared', 'void']);
export type HoldState = z.infer<typeof HoldState>;

export const HoldClearMode = z.enum([
  'mark_ready',
  'backup_clear',
  'clearance_granted',
  'stale_override',
  'revision_updated',
]);
export type HoldClearMode = z.infer<typeof HoldClearMode>;

export const ApprovalState = z.enum(['active', 'consumed', 'retired']);
export type ApprovalState = z.infer<typeof ApprovalState>;

export const ApprovalRetiredReason = z.enum([
  'revision_changed',
  'hold_placed',
  'transfer',
  'grant_revoked',
  'presend_failure',
  'cancelled',
]);
export type ApprovalRetiredReason = z.infer<typeof ApprovalRetiredReason>;

export const HandoffKind = z.enum(['lease', 'transfer']);
export type HandoffKind = z.infer<typeof HandoffKind>;

export const HandoffState = z.enum([
  'offered',
  'active',
  'pending_checkpoint',
  'accepted',
  'returned',
  'expired',
  'revoked',
  'declined',
  'cancelled',
]);
export type HandoffState = z.infer<typeof HandoffState>;

// Judgments and jobs
export const JudgmentOp = z.enum(['conflict_warning', 'decision_chip']);
export type JudgmentOp = z.infer<typeof JudgmentOp>;

export const JudgmentState = z.enum([
  'requested',
  'decided',
  'abstained',
  'failed',
  'skipped_budget',
]);
export type JudgmentState = z.infer<typeof JudgmentState>;

export const JobState = z.enum(['queued', 'claimed', 'done', 'dead']);
export type JobState = z.infer<typeof JobState>;
