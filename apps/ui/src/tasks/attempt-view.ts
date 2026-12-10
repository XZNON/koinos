import type { AttemptDto, TaskDto } from '@koinos/contracts';

/** The state words of 10 §4.3 for one attempt. */
export function attemptLabel(a: Pick<AttemptDto, 'state' | 'outcome'>): string {
  switch (a.state) {
    case 'starting':
      return 'Starting';
    case 'running':
      return 'Running';
    case 'stopping':
      return 'Stopping…';
    case 'unresolved':
      return 'Stop not confirmed · restart blocked';
    case 'ended':
      switch (a.outcome) {
        case 'stopped':
          return 'Stopped (confirmed)';
        case 'failed':
          return 'Failed';
        case 'completed':
          return 'Completed';
        case 'fenced':
          return 'Fenced';
        case 'released':
          return 'Released';
        case 'cancelled':
          return 'Cancelled';
        default:
          return 'Ended';
      }
  }
}

/** One line under an attempt: how it began, or the evidence its stop left. Null when there is nothing to say. */
export function attemptNote(a: AttemptDto, all: readonly AttemptDto[]): string | null {
  const prev = all.find((x) => x.attemptNo === a.attemptNo - 1);
  if (prev?.state === 'ended' && prev.outcome === 'failed') {
    return `Attempt ${prev.attemptNo} failed · restarting from checkpoint`;
  }
  // INV-20: after a person's stop the next attempt exists only because a person restarted it.
  if (prev?.state === 'ended' && prev.outcome === 'stopped') {
    return `Restarted by a person after attempt ${prev.attemptNo} stopped`;
  }
  if (a.stopEvidence) return `Evidence: ${a.stopEvidence}`;
  return null;
}

export interface AttemptActions {
  stop: boolean;
}

/** Stop comes from the server's `stop` flag; the UI only withholds it where the command would 409 or fence. */
export function attemptActions(task: TaskDto, a: AttemptDto): AttemptActions {
  return {
    stop:
      task.viewerCan.stop &&
      a.attemptNo === task.currentAttemptNo &&
      a.executorKind === 'internal' &&
      (a.state === 'starting' || a.state === 'running'),
  };
}

export interface RecoveryBanner {
  title: string;
  actions: { restart: boolean; reassign: boolean; fail: boolean };
}

/** The recovering banner (10 §4.3). Its buttons are the server's `restart`, `assign` and `fail` flags. */
export function recoveryBanner(task: TaskDto): RecoveryBanner | null {
  if (task.status !== 'recovering') return null;
  const last = task.attempts.at(-1);
  const actions = {
    restart: task.viewerCan.restart,
    reassign: task.viewerCan.assign,
    fail: task.viewerCan.fail,
  };
  if (last?.state === 'unresolved') {
    return { title: 'Stop not confirmed · restart blocked', actions };
  }
  if (task.escalated) return { title: 'Needs your direction', actions };
  if (last?.state === 'ended' && last.outcome === 'stopped') {
    return { title: `Attempt ${last.attemptNo} stopped · waiting for a restart`, actions };
  }
  return { title: 'Needs your direction', actions };
}

export interface WaitingInputBanner {
  text: string;
  threadRootId: string | null;
  canReply: boolean;
}

/** "Waiting for <person>: <question>"; Reply shows only to the person the server says may answer. */
export function waitingInputBanner(task: TaskDto): WaitingInputBanner | null {
  if (task.status !== 'waiting' || task.waiting?.kind !== 'input') return null;
  const who = task.waiting.onPerson?.displayName ?? 'an answer';
  // The question message names its addressee ("For Asha: ..."); the banner says that once.
  const prefix = `For ${who}: `;
  const asked = task.waiting.question;
  const question = asked?.startsWith(prefix) ? asked.slice(prefix.length) : asked;
  return {
    text: question ? `Waiting for ${who}: ${question}` : `Waiting for ${who}`,
    threadRootId: task.waiting.messageId,
    canReply: task.viewerCan.answer && task.waiting.messageId !== null,
  };
}

/** The checkpoint's fields as short lines (07 `checkpoint`); unknown shapes show nothing. */
export function checkpointLines(cp: Record<string, unknown>): string[] {
  const list = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  const lines: string[] = [];
  const done = list(cp.completed_steps);
  if (done.length) lines.push(`Done: ${done.join('; ')}`);
  if (typeof cp.next_step === 'string' && cp.next_step) lines.push(`Next: ${cp.next_step}`);
  const open = list(cp.open_questions);
  if (open.length) lines.push(`Open: ${open.join('; ')}`);
  if (typeof cp.notes === 'string' && cp.notes) lines.push(`Notes: ${cp.notes}`);
  return lines;
}
