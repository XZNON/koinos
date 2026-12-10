import { TaskStatus } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { KoinosError } from '../errors.js';
import {
  canApply,
  childDepth,
  childGrant,
  effectiveController,
  isSuitable,
  nextStatus,
  type TaskEvent,
} from './rules.js';

const code = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (e) {
    return e instanceof KoinosError ? e.code : 'other';
  }
  return undefined;
};

describe('INV-07 childGrant', () => {
  it('is the intersection of requested, caller and assignee and never grows', () => {
    expect(childGrant(['get', 'reply', 'delegate'], ['get', 'reply'], ['get', 'delegate'])).toEqual(
      ['get'],
    );
  });
  it('a tool the caller lacks never appears even when requested', () => {
    const grant = childGrant(['direct_task', 'get'], ['get', 'reply'], ['get', 'direct_task']);
    expect(grant).toEqual(['get']);
  });
  it('omitting the request gives caller and assignee in common', () => {
    expect(childGrant(undefined, ['get', 'reply', 'report'], ['report', 'get'])).toEqual([
      'get',
      'report',
    ]);
  });
  it('an empty request grants nothing', () => {
    expect(childGrant([], ['get'], ['get'])).toEqual([]);
  });
});

describe('INV-07 depth', () => {
  it('a root is 0, then 1, then 2, and a child of 2 is refused limit_exceeded', () => {
    expect(childDepth(null)).toBe(0);
    expect(childDepth(0)).toBe(1);
    expect(childDepth(1)).toBe(2);
    expect(code(() => childDepth(2))).toBe('limit_exceeded');
  });
});

describe('D05 isSuitable', () => {
  const qa = { accepts: ['verify'], team: 'qa' };
  it('kind outside accepts is unsuitable', () => {
    expect(isSuitable(qa, { kind: 'work', team: null })).toBe(false);
  });
  it('a null task team matches any agent; a set team needs equality', () => {
    expect(isSuitable(qa, { kind: 'verify', team: null })).toBe(true);
    expect(isSuitable(qa, { kind: 'verify', team: 'qa' })).toBe(true);
    expect(isSuitable(qa, { kind: 'verify', team: 'frontend' })).toBe(false);
    expect(isSuitable({ accepts: ['verify'], team: null }, { kind: 'verify', team: 'qa' })).toBe(
      false,
    );
  });
});

describe('05 task transition table', () => {
  const listed = new Set([
    'offered:accept',
    'offered:decline',
    'offered:unsuitable',
    'offered:assign',
    'unassigned:assign',
    'unassigned:unsuitable',
    'active:wait',
    'waiting:wake',
    'active:report_review',
    'active:report_done',
    'review:accept_result',
    'review:request_revision',
    'review:reoffer',
    'active:fail',
    'recovering:fail',
    'active:recover',
    'waiting:recover',
    'recovering:restart',
    'recovering:assign',
    'active:release',
    'waiting:release',
  ]);
  const events: TaskEvent[] = [
    'assign',
    'accept',
    'decline',
    'unsuitable',
    'wait',
    'wake',
    'report_review',
    'report_done',
    'accept_result',
    'request_revision',
    'reoffer',
    'fail',
    'recover',
    'restart',
    'release',
  ];
  it('every (status, event) pair not listed is conflict', () => {
    for (const status of TaskStatus.options) {
      for (const event of events) {
        if (listed.has(`${status}:${event}`)) continue;
        expect(
          code(() => nextStatus(status, event)),
          `${status}:${event}`,
        ).toBe('conflict');
      }
    }
  });
  it('cancel works from any non-terminal status only', () => {
    for (const status of TaskStatus.options) {
      const terminal = ['done', 'cancelled', 'failed'].includes(status);
      expect(code(() => nextStatus(status, 'cancel'))).toBe(terminal ? 'conflict' : undefined);
    }
  });
});

describe('effectiveController', () => {
  it('falls back when no controller is set', () => {
    expect(effectiveController({ controller: null, fallback: 'lead' })).toBe('lead');
    expect(effectiveController({ controller: 'c', fallback: 'lead' })).toBe('c');
    expect(effectiveController({ controller: null, fallback: null })).toBeNull();
  });
});

describe('canApply (the shared table behind the viewer flags)', () => {
  it('allows assign only from unassigned or offered, and fail only from active or recovering', () => {
    for (const s of ['unassigned', 'offered'] as const) expect(canApply(s, 'assign')).toBe(true);
    for (const s of ['active', 'waiting', 'review', 'done'] as const)
      expect(canApply(s, 'assign')).toBe(false);
    for (const s of ['active', 'recovering'] as const) expect(canApply(s, 'fail')).toBe(true);
    for (const s of ['offered', 'waiting', 'review', 'done'] as const)
      expect(canApply(s, 'fail')).toBe(false);
    expect(canApply('offered', 'cancel')).toBe(true);
    expect(canApply('done', 'cancel')).toBe(false);
  });
});
