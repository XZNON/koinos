import type { ActionDto, ApprovalDto } from '@koinos/contracts';

export type CardButtonId =
  | 'approve'
  | 'confirm'
  | 'confirm_in_jira'
  | 'cancel'
  | 'check_again'
  | 'check_in_jira'
  | 'send_again';

export interface CardButton {
  id: CardButtonId;
  label: string;
  disabled: boolean;
  /** Why the button is disabled; shown beside it. */
  reason?: string;
}

export interface CardView {
  /** The state line shown on the card. */
  status: string;
  buttons: CardButton[];
  /** Extra lines: retired approvals, receipt, discrepancy, the "needs a publisher" notice. */
  lines: string[];
  needsPublisher: boolean;
}

export interface CardContext {
  /** True in the Forge build, where "Confirm send" and "Check again" are possible (09 §2.2). */
  forge: boolean;
  /** Set after a 409: who changed the action first ("Updated by <actor> just now"). */
  updatedBy?: string;
  /** Display names by principal id, for approval lines. */
  names?: ReadonlyMap<string, string>;
}

const RETIRED: Record<string, string> = {
  revision_changed: 'the draft changed',
  hold_placed: 'a hold was placed',
  transfer: 'the room control moved',
  grant_revoked: 'the publisher role was removed',
  cancelled: 'the send was cancelled',
  presend_failure: 'the send could not start',
  expired: 'it expired',
};

function retiredLines(approvals: readonly ApprovalDto[], ctx: CardContext): string[] {
  return approvals
    .filter((a) => a.state === 'retired')
    .map((a) => {
      // D15: a transfer retires every pending approval; the card says so in the words of 10 §4.5.
      if (a.retiredReason === 'transfer')
        return 'Approval retired · transfer · needs fresh approval';
      const who = ctx.names?.get(a.publisherId) ?? 'A publisher';
      const why = a.retiredReason ? (RETIRED[a.retiredReason] ?? a.retiredReason) : 'it changed';
      return `${who}'s approval was retired: ${why}.`;
    });
}

function reasonOf(record: Record<string, unknown> | null): string | null {
  const reason = record?.reason ?? record?.code;
  return typeof reason === 'string' ? reason : null;
}

function discrepancyLines(action: ActionDto): string[] {
  const d = action.discrepancy;
  if (!d) return [];
  const checked = typeof d.checkedAt === 'string' ? ` (checked ${d.checkedAt})` : '';
  if (d.kind === 'not_found') return [`Jira has no matching comment for this send${checked}.`];
  if (d.kind === 'mismatch')
    return [`Jira has a comment that does not match what was approved${checked}.`];
  return [];
}

/**
 * What the Send card shows for an action (10 §4.4): the state, the lines under it and exactly the
 * buttons the server allows this viewer (`action.viewer`). The server decides; the card never
 * infers authority from a role.
 */
export function sendCardView(action: ActionDto, ctx: CardContext): CardView {
  const lines = ctx.updatedBy ? [`Updated by ${ctx.updatedBy} just now.`] : [];
  const buttons: CardButton[] = [];
  const v = action.viewer;
  const live = action.approval;
  const activeHold = action.holds.find((h) => h.state === 'active');
  let status: string;
  let needsPublisher = false;

  switch (action.state) {
    case 'proposed': {
      lines.push(...retiredLines(action.approvals, ctx));
      if (activeHold) lines.push(`Blocked by a hold: ${activeHold.reason}`);
      if (live?.state === 'active') {
        const who = ctx.names?.get(live.publisherId) ?? 'A publisher';
        status = `Approved by ${who}; waiting for confirmation`;
        if (v.canConfirm) {
          buttons.push(
            ctx.forge
              ? { id: 'confirm', label: 'Confirm send', disabled: false }
              : { id: 'confirm_in_jira', label: 'Confirm in Jira', disabled: false },
          );
        }
      } else {
        status = 'Proposed; waiting for approval';
        if (v.canApprove) buttons.push({ id: 'approve', label: 'Approve', disabled: false });
        else if (!activeHold) {
          needsPublisher = true;
          lines.push('Needs a publisher');
        }
      }
      if (v.canCancel) buttons.push({ id: 'cancel', label: 'Cancel send', disabled: false });
      break;
    }
    case 'dispatching':
      status = 'Sending…';
      break;
    case 'posted':
      status = `Posted to ${action.target.issueKey}`;
      break;
    case 'failed': {
      status = `Jira refused the comment on ${action.target.issueKey}`;
      const why = reasonOf(action.receipt);
      if (why) lines.push(why);
      break;
    }
    case 'unknown': {
      status = `Not sure whether the comment reached ${action.target.issueKey}`;
      lines.push(...discrepancyLines(action));
      if (v.canCheckAgain) {
        buttons.push(
          ctx.forge
            ? { id: 'check_again', label: 'Check again', disabled: false }
            : { id: 'check_in_jira', label: 'Check in Jira', disabled: false },
        );
      }
      if (v.canSendAgain) buttons.push({ id: 'send_again', label: 'Send again', disabled: false });
      break;
    }
    case 'retried':
      status = 'Sent again; this attempt is closed';
      lines.push(...discrepancyLines(action));
      break;
    case 'cancelled':
      status = 'Cancelled';
      lines.push(...retiredLines(action.approvals, ctx));
      break;
  }
  return { status, buttons, lines, needsPublisher };
}

export type SendStepId = 'holds' | 'approval' | 'confirm' | 'result';

export interface SendStep {
  id: SendStepId;
  label: string;
  state: 'done' | 'current' | 'todo';
}

const STEP_LABELS: Record<SendStepId, string> = {
  holds: 'Holds',
  approval: 'Approval',
  confirm: 'Confirm',
  result: 'Result',
};

/**
 * Where the send is on its way: holds, approval, confirm, result. Read only from the fields the card
 * already shows (`state`, `holds`, `approval`); it grants nothing. A cancelled send has no way left.
 */
export function sendSteps(action: ActionDto): SendStep[] | null {
  if (action.state === 'cancelled') return null;
  let current = 3;
  let finished = false;
  if (action.state === 'proposed') {
    if (action.holds.some((h) => h.state === 'active')) current = 0;
    else if (action.approval?.state === 'active') current = 2;
    else current = 1;
  } else if (action.state !== 'dispatching' && action.state !== 'unknown') {
    finished = true;
  }
  const ids: SendStepId[] = ['holds', 'approval', 'confirm', 'result'];
  return ids.map((id, i) => ({
    id,
    label: STEP_LABELS[id],
    state: i < current || (finished && i === current) ? 'done' : i === current ? 'current' : 'todo',
  }));
}
