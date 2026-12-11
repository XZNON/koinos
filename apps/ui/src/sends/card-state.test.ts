import type { ActionDto, ApprovalDto } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { sendCardView, sendSteps } from './card-state.js';

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const target = { cloudId: 'c', issueKey: 'CKO-1' };
const approval = (over: Partial<ApprovalDto> = {}): ApprovalDto => ({
  id: id(10),
  actionId: id(1),
  publisherId: id(20),
  artifactRevisionId: id(2),
  target,
  audience: { issue: true },
  state: 'active',
  retiredReason: null,
  createdAt: '2026-12-10T10:00:00.000Z',
  endedAt: null,
  ...over,
});
const action = (over: Partial<ActionDto> = {}): ActionDto => ({
  id: id(1),
  roomId: id(3),
  artifactId: id(4),
  artifactRevisionId: id(2),
  revNo: 1,
  connector: 'jira',
  operation: 'comment.create',
  target,
  audience: { issue: true },
  state: 'proposed',
  createdBy: id(30),
  claimedBy: null,
  claimedAt: null,
  uncertainSince: null,
  holds: [],
  approval: null,
  approvals: [],
  receipt: null,
  discrepancy: null,
  retryOf: null,
  viewer: {
    canApprove: false,
    canConfirm: false,
    canCancel: false,
    canSendAgain: false,
    canCheckAgain: false,
    canPlaceHold: false,
  },
  version: 1,
  createdAt: '2026-12-10T10:00:00.000Z',
  ...over,
});
const staleHold: ActionDto['holds'][number] = {
  id: id(5),
  actionId: id(1),
  kind: 'stale',
  reason: 'Source moved',
  state: 'active',
  placedBy: { id: id(9), kind: 'system', displayName: 'Koinos', simulated: false, actsFor: null },
  publicationId: null,
  publication: null,
  decisionRevision: null,
  clearMode: null,
  clearedBy: null,
  clearReason: null,
  createdAt: '2026-12-10T10:00:00.000Z',
  clearedAt: null,
  viewer: {
    canMarkReady: false,
    canBackupClear: false,
    canOverrideStale: false,
    canGrantClearance: false,
  },
};
const labels = (a: ActionDto, forge = false) =>
  sendCardView(a, { forge }).buttons.map((b) => b.label);

describe('sendCardView', () => {
  it('proposed: a publisher sees Approve; everyone else sees "Needs a publisher"', () => {
    const mine = action({
      viewer: {
        canApprove: true,
        canConfirm: false,
        canCancel: true,
        canSendAgain: false,
        canCheckAgain: false,
        canPlaceHold: false,
      },
    });
    expect(labels(mine)).toEqual(['Approve', 'Cancel send']);
    const view = sendCardView(action(), { forge: false });
    expect(view.buttons).toEqual([]);
    expect(view.needsPublisher).toBe(true);
    expect(view.lines).toContain('Needs a publisher');
  });

  it('approved: Forge says "Confirm send", standalone says "Confirm in Jira"', () => {
    const a = action({
      approval: approval(),
      approvals: [approval()],
      viewer: {
        canApprove: false,
        canConfirm: true,
        canCancel: true,
        canSendAgain: false,
        canCheckAgain: false,
        canPlaceHold: false,
      },
    });
    expect(labels(a, true)).toEqual(['Confirm send', 'Cancel send']);
    expect(labels(a, false)).toEqual(['Confirm in Jira', 'Cancel send']);
  });

  it('approved: a viewer who may not confirm gets no confirm button', () => {
    const a = action({ approval: approval(), approvals: [approval()] });
    expect(labels(a, true)).toEqual([]);
  });

  it('shows retired approvals with their reason and offers Approve again', () => {
    const retired = approval({ state: 'retired', retiredReason: 'revision_changed' });
    const view = sendCardView(
      action({
        approvals: [retired],
        viewer: {
          canApprove: true,
          canConfirm: false,
          canCancel: false,
          canSendAgain: false,
          canCheckAgain: false,
          canPlaceHold: false,
        },
      }),
      { forge: false, names: new Map([[id(20), 'Pia']]) },
    );
    expect(view.lines).toContain("Pia's approval was retired: the draft changed.");
    expect(view.buttons.map((b) => b.id)).toEqual(['approve']);
  });

  it('D15: a transfer retires the approval, says a fresh one is needed and never offers Confirm', () => {
    const retired = approval({ state: 'retired', retiredReason: 'transfer' });
    const none = {
      canApprove: false,
      canConfirm: false,
      canCancel: false,
      canSendAgain: false,
      canCheckAgain: false,
      canPlaceHold: false,
    };
    const view = sendCardView(action({ approvals: [retired], viewer: none }), { forge: false });
    expect(view.lines).toContain('Approval retired · transfer · needs fresh approval');
    expect(view.buttons).toEqual([]);
    const publisher = sendCardView(
      action({ approvals: [retired], viewer: { ...none, canApprove: true } }),
      { forge: false },
    );
    expect(publisher.buttons.map((b) => b.id)).toEqual(['approve']);
  });

  it('an active hold blocks and says why', () => {
    const view = sendCardView(action({ holds: [staleHold] }), { forge: false });
    expect(view.lines).toContain('Blocked by a hold: Source moved');
    expect(view.needsPublisher).toBe(false);
  });

  it('dispatching shows Sending… and no buttons', () => {
    const view = sendCardView(action({ state: 'dispatching' }), { forge: true });
    expect(view.status).toBe('Sending…');
    expect(view.buttons).toEqual([]);
  });

  it('posted and failed show their results', () => {
    expect(sendCardView(action({ state: 'posted' }), { forge: true }).status).toBe(
      'Posted to CKO-1',
    );
    const failed = sendCardView(action({ state: 'failed', receipt: { reason: 'forbidden' } }), {
      forge: true,
    });
    expect(failed.status).toContain('refused');
    expect(failed.lines).toContain('forbidden');
  });

  it('unknown: Forge offers Check again, standalone Check in Jira; Send again only when allowed', () => {
    const unknown = action({ state: 'unknown' });
    // The server decides: a viewer without canCheckAgain sees no check button.
    expect(labels(unknown, true)).toEqual([]);
    expect(labels(unknown, false)).toEqual([]);
    const publisher = action({
      state: 'unknown',
      viewer: {
        canApprove: false,
        canConfirm: false,
        canCancel: false,
        canSendAgain: true,
        canCheckAgain: true,
        canPlaceHold: false,
      },
    });
    expect(labels(publisher, true)).toEqual(['Check again', 'Send again']);
    expect(labels(publisher, false)).toEqual(['Check in Jira', 'Send again']);
  });

  it('unknown after a check shows the discrepancy', () => {
    const view = sendCardView(
      action({ state: 'unknown', discrepancy: { kind: 'not_found', checkedAt: 'T' } }),
      { forge: true },
    );
    expect(view.lines[0]).toContain('no matching comment');
    const mismatch = sendCardView(action({ state: 'unknown', discrepancy: { kind: 'mismatch' } }), {
      forge: true,
    });
    expect(mismatch.lines[0]).toContain('does not match');
  });

  it('retried is closed with no buttons', () => {
    const view = sendCardView(action({ state: 'retried' }), { forge: true });
    expect(view.buttons).toEqual([]);
    expect(view.status).toContain('closed');
  });

  it('after a 409 the card says who updated it', () => {
    const view = sendCardView(action({ state: 'posted' }), { forge: true, updatedBy: 'Pia' });
    expect(view.lines[0]).toBe('Updated by Pia just now.');
  });

  it('INV-29 INV-12 a persona viewer (all server flags false) sees no Approve, Confirm, Send again or Check again', () => {
    const hidden = ['Approve', 'Confirm send', 'Confirm in Jira', 'Send again', 'Check again'];
    const states: ActionDto[] = [
      action(),
      action({ approval: approval(), approvals: [approval()] }),
      action({ state: 'unknown' }),
    ];
    for (const a of states) {
      for (const forge of [false, true]) {
        for (const label of labels(a, forge)) expect(hidden).not.toContain(label);
      }
    }
  });
});

describe('sendSteps (holds, approval, confirm, result)', () => {
  const states = (a: ActionDto) => sendSteps(a)?.map((s) => `${s.id}:${s.state}`);

  it('sits on holds while a hold is active', () => {
    expect(states(action({ holds: [staleHold] }))).toEqual([
      'holds:current',
      'approval:todo',
      'confirm:todo',
      'result:todo',
    ]);
  });

  it('sits on approval until an approval is active', () => {
    expect(states(action())).toEqual([
      'holds:done',
      'approval:current',
      'confirm:todo',
      'result:todo',
    ]);
  });

  it('sits on confirm once approved', () => {
    expect(states(action({ approval: approval() }))).toEqual([
      'holds:done',
      'approval:done',
      'confirm:current',
      'result:todo',
    ]);
  });

  it('sits on result while sending and when the outcome is unknown', () => {
    for (const state of ['dispatching', 'unknown'] as const) {
      expect(states(action({ state }))).toEqual([
        'holds:done',
        'approval:done',
        'confirm:done',
        'result:current',
      ]);
    }
  });

  it('finishes every step once posted, refused or sent again', () => {
    for (const state of ['posted', 'failed', 'retried'] as const) {
      expect(states(action({ state }))).toEqual([
        'holds:done',
        'approval:done',
        'confirm:done',
        'result:done',
      ]);
    }
  });

  it('shows no steps for a cancelled send', () => {
    expect(sendSteps(action({ state: 'cancelled' }))).toBeNull();
  });
});
