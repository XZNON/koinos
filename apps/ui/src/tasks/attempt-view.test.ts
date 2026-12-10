import type { AttemptDto, TaskDto } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import {
  attemptActions,
  attemptLabel,
  attemptNote,
  checkpointLines,
  recoveryBanner,
  waitingInputBanner,
} from './attempt-view.js';

const attempt = (over: Partial<AttemptDto>): AttemptDto => ({
  attemptNo: 1,
  executorPrincipalId: 'a1',
  executorKind: 'internal',
  state: 'running',
  outcome: null,
  startedAt: '2026-06-01T10:00:00.000Z',
  endedAt: null,
  stopRequestedAt: null,
  stopConfirmedAt: null,
  stopEvidence: null,
  leaseExpiresAt: null,
  checkpoint: {},
  lateResults: [],
  ...over,
});
const none = {
  manage: false,
  assign: false,
  respond: false,
  report: false,
  review: false,
  cancel: false,
  fail: false,
  offerControl: false,
  stop: false,
  restart: false,
  answer: false,
  declineForAgent: false,
};
const task = (over: Partial<TaskDto>): TaskDto =>
  ({
    status: 'active',
    currentAttemptNo: 1,
    restartCount: 0,
    escalated: false,
    waiting: null,
    attempts: [],
    viewerCan: none,
    ...over,
  }) as unknown as TaskDto;

describe('attemptLabel (10 §4.3)', () => {
  it('names each state and outcome', () => {
    expect(attemptLabel(attempt({ state: 'running' }))).toBe('Running');
    expect(attemptLabel(attempt({ state: 'stopping' }))).toBe('Stopping…');
    expect(attemptLabel(attempt({ state: 'ended', outcome: 'stopped' }))).toBe(
      'Stopped (confirmed)',
    );
    expect(attemptLabel(attempt({ state: 'ended', outcome: 'failed' }))).toBe('Failed');
    expect(attemptLabel(attempt({ state: 'ended', outcome: 'completed' }))).toBe('Completed');
    expect(attemptLabel(attempt({ state: 'unresolved' }))).toBe(
      'Stop not confirmed · restart blocked',
    );
  });
});

describe('attemptNote', () => {
  it('says an automatic restart carried the previous checkpoint', () => {
    const failed = attempt({ attemptNo: 1, state: 'ended', outcome: 'failed' });
    const next = attempt({ attemptNo: 2 });
    expect(attemptNote(next, [failed, next])).toBe('Attempt 1 failed · restarting from checkpoint');
  });
  it('INV-20: never claims a restart after a person stop', () => {
    const stopped = attempt({ attemptNo: 1, state: 'ended', outcome: 'stopped' });
    const next = attempt({ attemptNo: 2 });
    expect(attemptNote(next, [stopped, next])).toBe(
      'Restarted by a person after attempt 1 stopped',
    );
    expect(attemptNote(attempt({}), [attempt({})])).toBeNull();
  });
  it('shows stop evidence', () => {
    const a = attempt({ state: 'ended', outcome: 'stopped', stopEvidence: 'exit:SIGTERM' });
    expect(attemptNote(a, [])).toBe('Evidence: exit:SIGTERM');
  });
});

describe('attemptActions', () => {
  it('shows Stop only when the server allows it, on the live current internal attempt', () => {
    const t = task({ viewerCan: { ...none, stop: true } });
    expect(attemptActions(t, attempt({})).stop).toBe(true);
    expect(attemptActions(task({}), attempt({})).stop).toBe(false);
    expect(attemptActions(t, attempt({ state: 'stopping' })).stop).toBe(false);
    expect(attemptActions(t, attempt({ attemptNo: 0 })).stop).toBe(false);
  });
  it('never offers Stop on an external attempt, even if flagged', () => {
    const t = task({ viewerCan: { ...none, stop: true } });
    expect(attemptActions(t, attempt({ executorKind: 'external' })).stop).toBe(false);
  });
});

describe('recoveryBanner', () => {
  it('is null unless the task is recovering', () => {
    expect(recoveryBanner(task({}))).toBeNull();
  });
  it('INV-20: after a person stop it waits for Restart and never restarts by itself', () => {
    const t = task({
      status: 'recovering',
      attempts: [attempt({ state: 'ended', outcome: 'stopped' })],
      viewerCan: { ...none, restart: true, fail: true, assign: true },
    });
    const b = recoveryBanner(t);
    expect(b?.title).toBe('Attempt 1 stopped · waiting for a restart');
    expect(b?.title).not.toMatch(/restarting/);
    expect(b?.actions).toEqual({ restart: true, reassign: true, fail: true });
  });
  it('asks for direction after the escalation, and offers only what the server allows', () => {
    const t = task({
      status: 'recovering',
      escalated: true,
      attempts: [attempt({ state: 'ended', outcome: 'failed' })],
      viewerCan: { ...none, restart: true },
    });
    expect(recoveryBanner(t)?.title).toBe('Needs your direction');
    expect(recoveryBanner(t)?.actions).toEqual({ restart: true, reassign: false, fail: false });
  });
  it('blocks the restart while a stop is not confirmed', () => {
    const t = task({
      status: 'recovering',
      attempts: [attempt({ state: 'unresolved' })],
      viewerCan: { ...none, restart: false, fail: true },
    });
    expect(recoveryBanner(t)?.title).toBe('Stop not confirmed · restart blocked');
    expect(recoveryBanner(t)?.actions.restart).toBe(false);
  });
});

describe('waitingInputBanner', () => {
  const waiting = {
    kind: 'input' as const,
    onPrincipalId: 'p1',
    messageId: 'm1',
    onPerson: { id: 'p1', kind: 'user', displayName: 'Asha', simulated: false, actsFor: null },
    question: 'For Asha: Which currency?',
  };
  it('names the person and the question; Reply only when the server says answer', () => {
    const t = task({ status: 'waiting', waiting: waiting as TaskDto['waiting'] });
    expect(waitingInputBanner(t)).toEqual({
      text: 'Waiting for Asha: Which currency?',
      threadRootId: 'm1',
      canReply: false,
    });
    const mine = task({
      status: 'waiting',
      waiting: waiting as TaskDto['waiting'],
      viewerCan: { ...none, answer: true },
    });
    expect(waitingInputBanner(mine)?.canReply).toBe(true);
    expect(waitingInputBanner(task({}))).toBeNull();
  });
});

describe('checkpointLines', () => {
  it('lists completed steps, the next step and open questions', () => {
    expect(
      checkpointLines({
        completed_steps: ['read'],
        next_step: 'write',
        open_questions: ['why?'],
        notes: 'n',
      }),
    ).toEqual(['Done: read', 'Next: write', 'Open: why?', 'Notes: n']);
    expect(checkpointLines({})).toEqual([]);
  });
});
