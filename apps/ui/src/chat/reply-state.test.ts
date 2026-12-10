import { ReplyRequestState } from '@koinos/contracts';
import type { EventDto, ReplyRequestDto } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { applyReplyEvents, applyRequest, chipFor, requestsByMessage } from './reply-state.js';

const ME = '018f0000-0000-7000-8000-000000000001';
const OTHER = '018f0000-0000-7000-8000-000000000002';
const agent = {
  id: '018f0000-0000-7000-8000-0000000000a1',
  kind: 'agent' as const,
  displayName: 'Room master',
  simulated: false,
  actsFor: null,
};

const request = (
  over: Partial<ReplyRequestDto> & { id: string; state: ReplyRequestDto['state'] },
): ReplyRequestDto => ({
  roomId: '018f0000-0000-7000-8000-0000000000b1',
  messageId: '018f0000-0000-7000-8000-0000000000c1',
  agent,
  requestedBy: ME,
  readOnly: false,
  askCount: 0,
  createdAt: '2026-12-10T10:00:00.000Z',
  queuePosition: null,
  declineReason: null,
  pausedProvider: false,
  modelAccessOff: false,
  resumeAt: null,
  runId: null,
  ...over,
});
const id = (n: number) => `018f0000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const event = (seq: number, dto: ReplyRequestDto): EventDto => ({
  seq,
  kind: `reply_request.${dto.state}`,
  subjectKind: 'reply_request',
  subjectId: dto.id,
  actor: agent,
  realPrincipalId: agent.id,
  payload: { replyRequest: dto },
  createdAt: '2026-12-10T10:00:00.000Z',
});

describe('chipFor', () => {
  const expected: Record<ReplyRequestState, [string, string[]]> = {
    queued: ['Queued', ['cancel']],
    running: ['Answering…', []],
    answered: ['Answered', []],
    declined: ['Declined', []],
    failed: ['Failed', ['retry']],
    cancelled: ['Cancelled', []],
  };

  it.each(ReplyRequestState.options)(
    'maps %s to its wording and actions for the requester',
    (s) => {
      const chip = chipFor(request({ id: id(1), state: s }), ME);
      expect([chip.label, chip.actions]).toEqual(expected[s]);
    },
  );

  it('shows the queue position, the decline reason and the pause states, and invents nothing', () => {
    const label = (o: Partial<ReplyRequestDto> & { state: ReplyRequestDto['state'] }) =>
      chipFor(request({ id: id(1), ...o }), ME).label;
    expect(label({ state: 'queued', queuePosition: 2 })).toBe('Queued · #2');
    expect(label({ state: 'declined', declineReason: 'No reply was needed.' })).toBe(
      'Declined · No reply was needed.',
    );
    expect(label({ state: 'failed', modelAccessOff: true })).toBe('Paused: model access off');
    expect(label({ state: 'running', pausedProvider: true })).toBe('Agent unavailable, retrying');
    expect(label({ state: 'queued', queuePosition: 1, resumeAt: '2026-12-11T00:05:00.000Z' })).toBe(
      'Paused · daily limit · resumes tomorrow',
    );
    expect(
      chipFor(request({ id: id(1), state: 'queued', resumeAt: '2026-12-11T00:05:00.000Z' }), ME)
        .actions,
    ).toEqual(['cancel']);
  });

  it('covers every state of the contract', () => {
    expect(Object.keys(expected).sort()).toEqual([...ReplyRequestState.options].sort());
  });

  it('offers cancel and retry only to the requester', () => {
    expect(chipFor(request({ id: id(1), state: 'queued' }), OTHER).actions).toEqual([]);
    expect(chipFor(request({ id: id(2), state: 'failed' }), OTHER).actions).toEqual([]);
  });

  it('offers Stop on a running chip with a live run, to the requester only (Q19)', () => {
    const running = request({ id: id(1), state: 'running', runId: id(9) });
    expect(chipFor(running, ME).actions).toEqual(['stop']);
    expect(chipFor(running, OTHER).actions).toEqual([]);
    expect(chipFor(request({ id: id(2), state: 'running', runId: null }), ME).actions).toEqual([]);
    expect(chipFor(request({ id: id(3), state: 'answered', runId: id(9) }), ME).actions).toEqual(
      [],
    );
  });

  it('links only an answered chip to the answer', () => {
    expect(chipFor(request({ id: id(1), state: 'answered' }), ME).linksToAnswer).toBe(true);
    expect(chipFor(request({ id: id(1), state: 'running' }), ME).linksToAnswer).toBe(false);
  });
});

describe('applyReplyEvents', () => {
  it('updates a chip as the request moves on and is idempotent on redelivery', () => {
    const queued = request({ id: id(1), state: 'queued' });
    const running = { ...queued, state: 'running' as const };
    const events = [event(5, queued), event(6, running)];
    const once = applyReplyEvents(new Map(), events);
    const twice = applyReplyEvents(once, events);
    expect(twice.get(queued.id)?.request.state).toBe('running');
    expect(twice.size).toBe(1);
  });

  it('ignores a late older event', () => {
    const queued = request({ id: id(1), state: 'queued' });
    const answered = { ...queued, state: 'answered' as const };
    const map = applyReplyEvents(new Map(), [event(9, answered), event(5, queued)]);
    expect(map.get(queued.id)?.request.state).toBe('answered');
  });

  it('ignores other kinds and malformed payloads', () => {
    const other: EventDto = {
      ...event(3, request({ id: id(1), state: 'queued' })),
      kind: 'run.running',
    };
    const bad: EventDto = { ...event(4, request({ id: id(2), state: 'queued' })), payload: {} };
    expect(applyReplyEvents(new Map(), [other, bad]).size).toBe(0);
  });
});

describe('applyRequest and requestsByMessage', () => {
  it('lets a mutation result stand until a newer event replaces it', () => {
    const queued = request({ id: id(1), state: 'queued' });
    const start = applyRequest(new Map(), queued, 5);
    const cancelled = applyRequest(start, { ...queued, state: 'cancelled' }, 5);
    expect(cancelled.get(queued.id)?.request.state).toBe('cancelled');
  });

  it('groups per message with independent chips per agent', () => {
    const a = request({ id: id(1), state: 'queued' });
    const b = request({
      id: id(2),
      state: 'running',
      agent: { ...agent, id: id(99), displayName: 'Other' },
      createdAt: '2026-12-10T10:00:01.000Z',
    });
    const map = applyReplyEvents(new Map(), [event(1, a), event(2, b)]);
    expect(
      requestsByMessage(map)
        .get(a.messageId)
        ?.map((r) => r.id),
    ).toEqual([a.id, b.id]);
  });

  it('after a retry only the newest request of that agent keeps a chip, so one Retry', () => {
    const failed = request({ id: id(1), state: 'failed' });
    const retried = request({
      id: id(2),
      state: 'queued',
      createdAt: '2026-12-10T10:05:00.000Z',
    });
    const map = applyReplyEvents(new Map(), [event(1, failed), event(2, retried)]);
    const chips = requestsByMessage(map).get(failed.messageId) ?? [];
    expect(chips.map((r) => r.id)).toEqual([retried.id]);
  });
});
