import { z } from 'zod';
import { IsoTimestamp, PrincipalRef, Uuid } from './common.js';

/** `event.subject_kind`: the table or concept an event is about. Append-only. */
export const SubjectKind = z.enum([
  'room',
  'house',
  'room_member',
  'principal',
  'invitation',
  'message',
  'reply_request',
  'notification',
  'task',
  'attempt',
  'run',
  'artifact',
  'decision',
  'decision_revision',
  'publication',
  'action',
  'hold',
  'approval',
  'handoff',
  'judgment',
  'demo',
  'pat',
]);
export type SubjectKind = z.infer<typeof SubjectKind>;

/**
 * Every `event.kind`, `<subject>.<transition>` (06 §Feed). A closed list: a slice that writes a new
 * kind appends it here in the same PR (11, shared-file rules). The part before the dot is a SubjectKind.
 */
export const EVENT_KINDS = [
  'message.created',
  'reply_request.queued',
  'reply_request.running',
  'reply_request.answered',
  'reply_request.declined',
  'reply_request.failed',
  'reply_request.cancelled',
  'run.starting',
  'run.running',
  'run.paused_provider',
  'run.completed',
  'run.failed',
  'run.stopped',
  'task.created',
  'task.updated',
  'task.status_changed',
  'task.reported',
  'task.reviewed',
  'task.dependency_added',
  'task.dependency_removed',
  'task.jira_linked',
  'task.jira_unlinked',
  'attempt.created',
  'attempt.late_result',
  'hold.placed',
  'attempt.stopping',
  'attempt.ended',
  'attempt.unresolved',
  'attempt.checkpoint_saved',
  'attempt.lease_renewed',
  'task.escalated',
  'hold.cleared',
  'judgment.decided',
  'judgment.dismissed',
  'room.created',
  'room.updated',
  'room_member.set',
  'room_member.removed',
  'artifact.created',
  'artifact.revision_saved',
  'action.proposed',
  'action.state_changed',
  'approval.created',
  'approval.retired',
  'handoff.offered',
  'handoff.state_changed',
  'decision_revision.proposed',
  'decision_revision.approved',
  'decision_revision.rejected',
  'decision_revision.withdrawn',
  'artifact.marked_stale',
  'publication.source_updated',
  'demo.persona_reset',
  'action.fault_injected',
  'publication.created',
  'publication.rejected',
  'publication.released',
  'publication.superseded',
  'publication.withdrawn',
  'publication.clearance_granted',
  'pat.created',
  'pat.revoked',
] as const;

export const EventKind = z.enum(EVENT_KINDS);
export type EventKind = z.infer<typeof EventKind>;

/** One row of the room feed (06 §Feed). `seq` is the plain per-room cursor (Q-13). */
export const EventDto = z.object({
  seq: z.number().int().positive(),
  kind: EventKind,
  subjectKind: SubjectKind,
  subjectId: Uuid,
  actor: PrincipalRef,
  realPrincipalId: Uuid,
  payload: z.record(z.string(), z.unknown()),
  createdAt: IsoTimestamp,
});
export type EventDto = z.infer<typeof EventDto>;
