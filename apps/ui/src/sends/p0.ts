import type { ActionDto, NotificationDto } from '@koinos/contracts';

/** How long the bar stays green after the outcome resolves (10 §4.6). */
export const RESOLVED_GREEN_MS = 10_000;

export interface P0Item {
  notificationId: string;
  actionId: string;
  roomId: string | null;
}

/**
 * The unresolved "unknown send outcome" P0s of the viewer, oldest first. A P0 is pinned and cannot
 * be dismissed: it leaves the list only when the server resolves it (05, 10 §4.6).
 */
export function unknownSendP0s(items: readonly NotificationDto[]): P0Item[] {
  return items
    .filter(
      (n) =>
        n.priority === 0 &&
        n.kind === 'action.unknown' &&
        n.subjectKind === 'action' &&
        (n.state === 'created' || n.state === 'seen'),
    )
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((n) => ({ notificationId: n.id, actionId: n.subjectId, roomId: n.roomId }));
}

export interface P0BarView {
  tone: 'red' | 'green';
  text: string;
  /** The retry affordance: Forge can re-check, standalone sends the person to Jira. */
  button: { id: 'check_again' | 'check_in_jira'; label: string } | null;
  /** "Send again…" opens the acknowledgement dialog; only when the server allows it. */
  sendAgain: boolean;
  /** "Open CKO-1 in Jira". */
  openInJira: { label: string };
  lines: string[];
}

/** The bar for one action (10 §4.6, D19): says so plainly, offers a check, never resends. */
export function p0BarView(
  action: ActionDto,
  ctx: { forge: boolean; resolvedAt: number | null; now: number },
): P0BarView | null {
  if (action.state === 'posted') {
    if (ctx.resolvedAt !== null && ctx.now - ctx.resolvedAt > RESOLVED_GREEN_MS) return null;
    return {
      tone: 'green',
      text: `Resolved: the comment on ${action.target.issueKey} was posted.`,
      button: null,
      sendAgain: false,
      openInJira: { label: `Open ${action.target.issueKey} in Jira` },
      lines: [],
    };
  }
  if (action.state !== 'unknown') return null;
  const d = action.discrepancy;
  const lines: string[] = [];
  if (d?.kind === 'not_found') lines.push('The last check found no matching comment in Jira.');
  if (d?.kind === 'mismatch')
    lines.push('The last check found a comment in Jira that does not match the approved text.');
  return {
    tone: 'red',
    text: `We could not confirm whether the comment on ${action.target.issueKey} was posted. Nothing will be sent again automatically.`,
    button: action.viewer.canCheckAgain
      ? ctx.forge
        ? { id: 'check_again', label: 'Check again' }
        : { id: 'check_in_jira', label: 'Check in Jira' }
      : null,
    sendAgain: action.viewer.canSendAgain,
    openInJira: { label: `Open ${action.target.issueKey} in Jira` },
    lines,
  };
}
