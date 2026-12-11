import { z } from 'zod';
import { CommandKey, IsoTimestamp, PrincipalRef, Uuid } from './common.js';
import { StaleBasisDto } from './decisions.js';
import { HandoffDto } from './handoffs.js';
import { HelperInput } from './mcp.js';
import {
  AttemptExecutorKind,
  AttemptOutcome,
  AttemptState,
  TaskKind,
  TaskOutcome,
  TaskStatus,
  TaskWaitingKind,
} from './states.js';

const Generation = z.number().int().nonnegative();
const Text = (max: number) => z.string().trim().min(1).max(max);

/** Board row and `GET /home` `myTasks` (06 §Tasks). */
export const TaskSummaryDto = z.object({
  id: Uuid,
  roomId: Uuid,
  title: z.string(),
  kind: TaskKind,
  status: TaskStatus,
  owner: PrincipalRef,
  assignee: PrincipalRef.nullable(),
  reviewerId: Uuid.nullable(),
  parentTaskId: Uuid.nullable(),
  updatedAt: IsoTimestamp,
});
export type TaskSummaryDto = z.infer<typeof TaskSummaryDto>;

export const AttemptDto = z.object({
  attemptNo: z.number().int().positive(),
  executorPrincipalId: Uuid,
  executorKind: AttemptExecutorKind,
  state: AttemptState,
  outcome: AttemptOutcome.nullable(),
  startedAt: IsoTimestamp,
  endedAt: IsoTimestamp.nullable(),
  stopRequestedAt: IsoTimestamp.nullable(),
  stopConfirmedAt: IsoTimestamp.nullable(),
  stopEvidence: z.string().nullable(),
  leaseExpiresAt: IsoTimestamp.nullable(),
  checkpoint: z.record(z.string(), z.unknown()),
  /** Output kept as evidence only (INV-18): never applied to the task. */
  lateResults: z.array(
    z.object({
      at: IsoTimestamp,
      source: z.enum(['bridge', 'supervisor']),
      tool: z.string().nullable(),
      text: z.string(),
    }),
  ),
});
export type AttemptDto = z.infer<typeof AttemptDto>;

/** Why an agent assignee did not take the task (D05); shown as "Queued for <lead>: ...". */
/** `kind`: not accepted; `team`: teams differ; `not_member`: no `direct` access to the room (D24). */
export const UnsuitableReason = z.enum(['kind', 'team', 'not_member', 'helper']);
export type UnsuitableReason = z.infer<typeof UnsuitableReason>;

export const QueuedFor = z.object({
  principal: PrincipalRef.nullable(),
  agent: PrincipalRef,
  kind: TaskKind,
  team: z.string().nullable(),
  reason: UnsuitableReason,
});
export type QueuedFor = z.infer<typeof QueuedFor>;

/**
 * What the viewer may do now, decided by the server from role and status (the UI never guesses
 * authority). Each flag is role plus the 05 transition table (`canApply`), the rules the commands
 * enforce. `manage` covers edit, dependencies and the Jira link (the owner or lead who is the task's
 * controller); `assign` adds the status check. Command responses carry all false: they have no viewer context, so
 * clients reload `GET /tasks/:id`.
 */
export const TaskViewerCan = z.object({
  manage: z.boolean(),
  assign: z.boolean(),
  respond: z.boolean(),
  /** The viewer is the person an offered external agent acts for: they may decline the offer for it. */
  declineForAgent: z.boolean(),
  report: z.boolean(),
  review: z.boolean(),
  cancel: z.boolean(),
  fail: z.boolean(),
  /** The task owner, with no open handoff on the task. */
  offerControl: z.boolean().default(false),
  /** Stop the current internal attempt (06 `POST /tasks/:id/stop`); never on an external one (ruling 5 on #35). */
  stop: z.boolean(),
  /** Restart a `recovering` task with no live attempt (06 `POST /tasks/:id/restart`, INV-19). */
  restart: z.boolean(),
  /** The person a `waiting(input)` task waits for: their reply in the thread wakes it (R3). */
  answer: z.boolean(),
});
export type TaskViewerCan = z.infer<typeof TaskViewerCan>;

export const TaskDto = TaskSummaryDto.extend({
  requestedInRoomId: Uuid,
  outputRoomId: Uuid,
  depth: z.number().int().min(0).max(2),
  team: z.string().nullable(),
  brief: z.string(),
  expectedResult: z.string(),
  completionRequires: z.array(z.string()),
  /** The effective controller: controller_principal_id, else the owner. */
  controller: PrincipalRef.nullable(),
  controlGeneration: z.number().int(),
  ownershipGeneration: z.number().int(),
  openHandoff: HandoffDto.optional(),
  currentAttemptNo: z.number().int(),
  restartCount: z.number().int(),
  waiting: z
    .object({
      kind: TaskWaitingKind,
      onPrincipalId: Uuid.nullable(),
      messageId: Uuid.nullable(),
      /** Who the task waits for, and the question asked (`input` only; the question is agent-authored). */
      onPerson: PrincipalRef.nullable(),
      question: z.string().nullable(),
    })
    .nullable(),
  /** The current attempt's checkpoint `next_step`. */
  checkpointSummary: z.string().nullable(),
  /** Recovering after the automatic restart also failed: waits for a person's direction (Q-12). */
  escalated: z.boolean(),
  result: z.record(z.string(), z.unknown()).nullable(),
  outcome: TaskOutcome.nullable(),
  stale: z.boolean(),
  /** The decision revisions this task relied on that are no longer the head (Stale badge). */
  staleBasis: z.array(StaleBasisDto),
  jiraIssueKey: z.string().nullable(),
  version: z.number().int(),
  createdAt: IsoTimestamp,
  attempts: z.array(AttemptDto),
  children: z.array(TaskSummaryDto),
  dependencies: z.array(TaskSummaryDto),
  queuedFor: QueuedFor.nullable(),
  /** Asks this task made (ruling 8 on #45): the room and waiting/released/rejected only, never "pending release". */
  openAsks: z.array(
    z.object({
      roomId: Uuid,
      roomName: z.string(),
      state: z.enum(['waiting', 'released', 'rejected']),
    }),
  ),
  viewerCan: TaskViewerCan,
});
export type TaskDto = z.infer<typeof TaskDto>;

export const CreateTaskBody = z.object({
  commandKey: CommandKey,
  controlGeneration: Generation,
  kind: z.enum(['work', 'verify']),
  title: Text(200),
  brief: Text(20_000),
  expectedResult: Text(4_000),
  completionRequires: z
    .array(z.enum(['work', 'artifact_approval', 'external_receipt']))
    .default(['work']),
  assigneeId: Uuid.optional(),
  /** S16 (D24): a new task-scoped helper instead of an assignee; a person writes only `name` and `duty`. */
  helper: HelperInput.optional(),
  reviewerId: Uuid.optional(),
  team: Text(60).optional(),
  dependsOn: z.array(Uuid).max(20).default([]),
  jiraIssueKey: z.string().optional(),
  parentTaskId: Uuid.optional(),
});
export type CreateTaskBody = z.infer<typeof CreateTaskBody>;

export const UpdateTaskBody = z.object({
  commandKey: CommandKey,
  controlGeneration: Generation,
  version: z.number().int().nonnegative(),
  title: Text(200).optional(),
  brief: Text(20_000).optional(),
  expectedResult: Text(4_000).optional(),
  reviewerId: Uuid.nullable().optional(),
});
export type UpdateTaskBody = z.infer<typeof UpdateTaskBody>;

export const AssignTaskBody = z.object({
  commandKey: CommandKey,
  controlGeneration: Generation,
  assigneeId: Uuid,
});
export type AssignTaskBody = z.infer<typeof AssignTaskBody>;

export const TaskCommandBody = z.object({ commandKey: CommandKey });
export type TaskCommandBody = z.infer<typeof TaskCommandBody>;

/** `POST /tasks/:id/stop` (06): fenced by `attemptNo`. */
export const StopTaskBody = z.object({
  commandKey: CommandKey,
  attemptNo: z.number().int().positive(),
});
export type StopTaskBody = z.infer<typeof StopTaskBody>;

/** `POST /tasks/:id/restart` G (06): an explicit restart; `direction` goes to the checkpoint `notes`. */
export const RestartTaskBody = z.object({
  commandKey: CommandKey,
  controlGeneration: Generation,
  direction: z.string().trim().min(1).max(2_000).optional(),
});
export type RestartTaskBody = z.infer<typeof RestartTaskBody>;

/** The result of a report (07 `report`, 06 `POST /tasks/:id/report`). */
export const ReportBody = z.object({
  commandKey: CommandKey,
  summary: Text(4_000),
  outcome: z.enum(['pass', 'fail']).optional(),
  details: z.string().max(20_000).optional(),
  evidenceRefs: z.array(z.string().max(500)).max(20).default([]),
  citedDecisionRevisionIds: z.array(Uuid).max(20).default([]),
});
export type ReportBody = z.infer<typeof ReportBody>;

/** `POST /tasks/:id/accept-result` and `/request-revision`: the reviewer (or the owner) decides. */
export const ReviewBody = z.object({ commandKey: CommandKey, note: Text(2_000).optional() });
export type ReviewBody = z.infer<typeof ReviewBody>;

export const DependencyBody = z.object({
  commandKey: CommandKey,
  controlGeneration: Generation,
  dependsOnTaskId: Uuid,
});
export type DependencyBody = z.infer<typeof DependencyBody>;

/** `DELETE /tasks/:id/dependencies/:depId` and `DELETE /tasks/:id/jira-link`. */
export const TaskGuardedBody = z.object({ commandKey: CommandKey, controlGeneration: Generation });
export type TaskGuardedBody = z.infer<typeof TaskGuardedBody>;

export const JiraLinkBody = z.object({
  commandKey: CommandKey,
  controlGeneration: Generation,
  issueKey: z.string().regex(/^[A-Z][A-Z0-9_]+-[0-9]+$/, 'issueKey must look like ABC-123'),
});
export type JiraLinkBody = z.infer<typeof JiraLinkBody>;

/** `GET /rooms/:id/tasks`: `canCreate` and `controlGeneration` are what `POST /rooms/:id/tasks` needs. */
export const TaskListDto = z.object({
  items: z.array(TaskSummaryDto),
  controlGeneration: z.number().int().nonnegative(),
  canCreate: z.boolean(),
});
export type TaskListDto = z.infer<typeof TaskListDto>;
