import type { QueuedFor, TaskDto, TaskStatus, TaskSummaryDto } from '@koinos/contracts';
import type { Tone } from '../ui/tone.js';

/** What a person sees for a status; a waiting task says what it waits for (10 §4.3). */
export function statusLabel(status: TaskStatus, waiting: TaskDto['waiting']): string {
  switch (status) {
    case 'offered':
      return 'Offered';
    case 'unassigned':
      return 'Unassigned';
    case 'active':
      return 'Active';
    case 'waiting':
      return waiting?.kind === 'input' ? 'Waiting for input' : 'Waiting for a dependency';
    case 'recovering':
      return 'Recovering';
    case 'review':
      return 'In review';
    case 'done':
      return 'Done';
    case 'cancelled':
      return 'Cancelled';
    case 'failed':
      return 'Failed';
  }
}

/** "Queued for <lead>: <agent> does not accept <kind> for team <team>" from `TaskDto.queuedFor`. */
export function queuedLine(q: QueuedFor): string {
  const name = q.agent.displayName;
  const why =
    q.reason === 'helper'
      ? `${name} is a helper for another task`
      : q.reason === 'not_member'
        ? `${name} is not a member of this room`
        : `${name} does not accept ${q.kind}${q.reason === 'team' && q.team ? ` for team ${q.team}` : ''}`;
  return q.principal ? `Queued for ${q.principal.displayName}: ${why}` : `Queued: ${why}`;
}

/** The banner of a waiting task (10 §4.3), or null. */
export function waitingBanner(task: TaskDto): string | null {
  const asked = task.openAsks.filter((a) => a.state === 'waiting').map((a) => a.roomName);
  if (asked.length > 0 && !['done', 'cancelled', 'failed'].includes(task.status))
    return `Waiting for an answer from ${asked.join(' and ')}`;
  if (task.status !== 'waiting' || !task.waiting) return null;
  if (task.waiting.kind === 'input') return 'Waiting for an answer';
  const open = task.dependencies.filter(
    (d) => !['done', 'cancelled', 'failed'].includes(d.status),
  ).length;
  return `Waiting for ${open} ${open === 1 ? 'dependency' : 'dependencies'} to finish`;
}

export interface TaskActions {
  assign: boolean;
  edit: boolean;
  links: boolean;
  accept: boolean;
  decline: boolean;
  report: boolean;
  acceptResult: boolean;
  requestRevision: boolean;
  cancel: boolean;
  fail: boolean;
}

/** Buttons come from the server's `viewerCan` only; the client never derives authority. */
export function taskActions(task: TaskDto): TaskActions {
  const can = task.viewerCan;
  return {
    assign: can.assign,
    edit: can.manage,
    links: can.manage,
    accept: can.respond,
    decline: can.respond || can.declineForAgent,
    report: can.report,
    acceptResult: can.review,
    requestRevision: can.review,
    cancel: can.cancel,
    fail: can.fail,
  };
}

const ORDER: TaskStatus[] = [
  'unassigned',
  'offered',
  'active',
  'waiting',
  'recovering',
  'review',
  'done',
  'failed',
  'cancelled',
];

export interface BoardColumn {
  status: TaskStatus;
  items: TaskSummaryDto[];
}

/** The board: one column per status in lifecycle order, empty columns dropped, server order kept. */
export function boardColumns(items: readonly TaskSummaryDto[]): BoardColumn[] {
  return ORDER.map((status) => ({
    status,
    items: items.filter((i) => i.status === status),
  })).filter((c) => c.items.length > 0);
}

/** The badge tone of a status chip; colour only helps, the label always carries the state. */
export function statusTone(status: TaskStatus): Tone {
  switch (status) {
    case 'active':
      return 'accent';
    case 'offered':
    case 'review':
      return 'info';
    case 'waiting':
    case 'recovering':
      return 'warning';
    case 'done':
      return 'success';
    case 'failed':
      return 'danger';
    default:
      return 'neutral';
  }
}
