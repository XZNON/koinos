import type { PrincipalRef, TaskDto, TaskSummaryDto } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import {
  boardColumns,
  queuedLine,
  statusLabel,
  statusTone,
  taskActions,
  waitingBanner,
} from './task-view.js';

const person = (id: string, displayName: string): PrincipalRef => ({
  id,
  kind: 'user',
  displayName,
  simulated: false,
  actsFor: null,
});
const agent = person('a1', 'QA Agent');
const base = {
  status: 'active',
  waiting: null,
  queuedFor: null,
  dependencies: [],
  openAsks: [],
  viewerCan: {
    manage: false,
    assign: false,
    respond: false,
    declineForAgent: false,
    report: false,
    review: false,
    cancel: false,
    stop: false,
    restart: false,
    answer: false,
    fail: false,
  },
} as unknown as TaskDto;
const task = (over: Partial<TaskDto>): TaskDto => ({ ...base, ...over });

describe('statusLabel', () => {
  it('names each status, and what a waiting task waits for', () => {
    expect(statusLabel('unassigned', null)).toBe('Unassigned');
    expect(statusLabel('active', null)).toBe('Active');
    expect(statusLabel('review', null)).toBe('In review');
    expect(
      statusLabel('waiting', {
        kind: 'input',
        onPrincipalId: null,
        messageId: null,
        onPerson: null,
        question: null,
      }),
    ).toBe('Waiting for input');
    expect(
      statusLabel('waiting', {
        kind: 'dependency',
        onPrincipalId: null,
        messageId: null,
        onPerson: null,
        question: null,
      }),
    ).toBe('Waiting for a dependency');
  });
});

describe('queuedLine', () => {
  it('says who the task is queued for and why (ruling 5)', () => {
    expect(
      queuedLine({
        principal: person('p1', 'Lena Lead'),
        agent,
        kind: 'verify',
        team: 'frontend',
        reason: 'team',
      }),
    ).toBe('Queued for Lena Lead: QA Agent does not accept verify for team frontend');
  });
  it('omits the team when the task has none, and never invents a person', () => {
    expect(queuedLine({ principal: null, agent, kind: 'work', team: null, reason: 'kind' })).toBe(
      'Queued: QA Agent does not accept work',
    );
  });
});

describe('waitingBanner', () => {
  it('shows only for waiting tasks', () => {
    expect(waitingBanner(task({ status: 'active' }))).toBeNull();
    expect(
      waitingBanner(
        task({
          status: 'waiting',
          waiting: {
            kind: 'input',
            onPrincipalId: 'p1',
            messageId: null,
            onPerson: null,
            question: null,
          },
        }),
      ),
    ).toBe('Waiting for an answer');
  });
  it('names the room an ask waits on, and never says "pending"', () => {
    const banner = waitingBanner(
      task({
        status: 'waiting',
        waiting: {
          kind: 'input',
          onPrincipalId: null,
          messageId: null,
          onPerson: null,
          question: null,
        },
        openAsks: [
          { roomId: 'r1', roomName: 'Backend', state: 'waiting' },
          { roomId: 'r2', roomName: 'Design', state: 'released' },
        ],
      }),
    );
    expect(banner).toBe('Waiting for an answer from Backend');
    expect(banner).not.toMatch(/pending/i);
    const two = waitingBanner(
      task({
        status: 'waiting',
        openAsks: [
          { roomId: 'r1', roomName: 'Backend', state: 'waiting' },
          { roomId: 'r2', roomName: 'Design', state: 'waiting' },
        ],
      }),
    );
    expect(two).toBe('Waiting for an answer from Backend and Design');
  });
  it('a released or rejected ask is not waited on', () => {
    expect(
      waitingBanner(
        task({
          status: 'active',
          openAsks: [{ roomId: 'r1', roomName: 'Backend', state: 'rejected' }],
        }),
      ),
    ).toBeNull();
  });
  it('counts the dependencies that are still open', () => {
    const deps = [{ status: 'done' }, { status: 'active' }, { status: 'review' }];
    expect(
      waitingBanner(
        task({
          status: 'waiting',
          waiting: {
            kind: 'dependency',
            onPrincipalId: null,
            messageId: null,
            onPerson: null,
            question: null,
          },
          dependencies: deps as TaskDto['dependencies'],
        }),
      ),
    ).toBe('Waiting for 2 dependencies to finish');
  });
});

describe('taskActions', () => {
  it('offers exactly what the server says the viewer may do, never a guess from role', () => {
    expect(Object.values(taskActions(task({}))).every((a) => !a)).toBe(true);
    const all = taskActions(
      task({
        viewerCan: {
          manage: true,
          assign: true,
          respond: true,
          declineForAgent: false,
          report: true,
          review: true,
          cancel: true,
          stop: false,
          restart: false,
          answer: false,
          fail: true,
          offerControl: false,
        },
      }),
    );
    expect(all).toEqual({
      assign: true,
      edit: true,
      links: true,
      accept: true,
      decline: true,
      report: true,
      acceptResult: true,
      requestRevision: true,
      cancel: true,
      fail: true,
    });
  });
});

describe('boardColumns', () => {
  const t = (id: string, status: string) => ({ id, status }) as unknown as TaskSummaryDto;
  it('groups by status in lifecycle order and drops empty columns', () => {
    const cols = boardColumns([
      t('1', 'done'),
      t('2', 'active'),
      t('3', 'active'),
      t('4', 'unassigned'),
    ]);
    expect(cols.map((c) => [c.status, c.items.map((i) => i.id)])).toEqual([
      ['unassigned', ['4']],
      ['active', ['2', '3']],
      ['done', ['1']],
    ]);
  });
  it('keeps the server order inside a column', () => {
    const cols = boardColumns([t('b', 'active'), t('a', 'active')]);
    expect(cols[0]?.items.map((i) => i.id)).toEqual(['b', 'a']);
  });
});

describe('statusTone', () => {
  it('tones every status and keeps the lifecycle ends apart', () => {
    expect(statusTone('done')).toBe('success');
    expect(statusTone('failed')).toBe('danger');
    expect(statusTone('waiting')).toBe('warning');
    expect(statusTone('unassigned')).toBe('neutral');
  });
});
