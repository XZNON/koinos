import type { TaskKind, TaskStatus } from '@koinos/contracts';
import { KoinosError } from '../errors.js';

/** Q-06: a task's depth never exceeds 2; a root task has depth 0 (ruling 4 on #24). */
export const MAX_TASK_DEPTH = 2;

export type TaskEvent =
  | 'assign'
  | 'accept'
  | 'decline'
  | 'unsuitable'
  | 'wait'
  | 'wake'
  | 'report_review'
  | 'report_done'
  | 'accept_result'
  | 'request_revision'
  | 'reoffer'
  | 'cancel'
  | 'fail'
  | 'recover'
  | 'restart'
  | 'release';

const TERMINAL: readonly TaskStatus[] = ['done', 'cancelled', 'failed'];

/** 05 Task, the rows S5a implements. Every other (status, event) pair is `conflict`. */
const TRANSITIONS: Readonly<Record<string, TaskStatus>> = {
  'offered:accept': 'active',
  'offered:decline': 'unassigned',
  'offered:unsuitable': 'unassigned',
  'offered:assign': 'offered',
  'unassigned:assign': 'offered',
  'unassigned:unsuitable': 'unassigned',
  'active:wait': 'waiting',
  'waiting:wake': 'active',
  'active:report_review': 'review',
  'active:report_done': 'done',
  'review:accept_result': 'done',
  'review:request_revision': 'active',
  // S11 (#46): a revision for an external agent is offered to it again; it claims it (D23).
  'review:reoffer': 'offered',
  'active:fail': 'failed',
  'recovering:fail': 'failed',
  // S7a (05 Task): an attempt that ended failed or stopped, or went unresolved; a person's Stop while
  // waiting (ruling 4 on #35); restart; reassign out of recovery (ruling 7); an external attempt
  // that was fenced or released (S11 seam).
  'active:recover': 'recovering',
  'waiting:recover': 'recovering',
  'recovering:restart': 'active',
  'recovering:assign': 'offered',
  'active:release': 'unassigned',
  // S11 ruling 2: an external attempt that lapsed or was released while the task waited (open
  // children, asks or an input request stay as they are; a later claim parks it again).
  'waiting:release': 'unassigned',
};

/** The status after `event`, or `conflict` carrying the current status (05, INV-23). */
export function nextStatus(from: TaskStatus, event: TaskEvent): TaskStatus {
  if (event === 'cancel' && !TERMINAL.includes(from)) return 'cancelled';
  const to = TRANSITIONS[`${from}:${event}`];
  if (!to) {
    throw new KoinosError('conflict', `A ${from} task cannot ${event.replace('_', ' ')}`, {
      status: from,
    });
  }
  return to;
}

/** Whether `event` is allowed from `from`: the one rule table the commands and the viewer flags share. */
export function canApply(from: TaskStatus, event: TaskEvent): boolean {
  try {
    nextStatus(from, event);
    return true;
  } catch {
    return false;
  }
}

/** D05: an agent takes a task only when it accepts the kind and, for a set team, matches it. */
export function isSuitable(
  definition: { accepts: readonly string[]; team: string | null },
  task: { kind: TaskKind; team: string | null },
): boolean {
  if (!definition.accepts.includes(task.kind)) return false;
  return task.team === null || definition.team === task.team;
}

/** Depth of a child of a task at `parentDepth`; a root has depth 0. Past the limit: `limit_exceeded`. */
export function childDepth(parentDepth: number | null): number {
  const depth = parentDepth === null ? 0 : parentDepth + 1;
  if (depth > MAX_TASK_DEPTH) {
    throw new KoinosError('limit_exceeded', `Delegation depth is limited to ${MAX_TASK_DEPTH}`);
  }
  return depth;
}

/**
 * INV-07: the child's grant is requested, intersected with the caller's grant and the assignee
 * definition's grant. Omitting `requested` means "everything the caller and the assignee share".
 * It never grows.
 */
export function childGrant(
  requested: readonly string[] | undefined,
  callerGrant: readonly string[],
  assigneeGrant: readonly string[],
): string[] {
  const caller = new Set(callerGrant);
  const assignee = new Set(assigneeGrant);
  const base = requested ?? callerGrant;
  return [...new Set(base)].filter((t) => caller.has(t) && assignee.has(t));
}

/** Ruling 2 on #24: room `controller ?? lead`, task `controller ?? owner`. */
export function effectiveController(row: {
  controller: string | null;
  fallback: string | null;
}): string | null {
  return row.controller ?? row.fallback;
}
