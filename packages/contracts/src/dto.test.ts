import { describe, expect, it } from 'vitest';
import {
  AcceptInvitationBody,
  CommandKey,
  EVENT_KINDS,
  EventsQuery,
  JOB_LANE_OF_KIND,
  JobKind,
  PostMessageBody,
  SubjectKind,
} from './index.js';

const KEY = '0190a5b2-7c3e-7d4f-8a1b-2c3d4e5f6a7b';
const ID = '0190a5b2-7c3e-7d4f-8a1b-2c3d4e5f6a7c';

describe('CommandKey', () => {
  it('accepts a uuid v7 and rejects other versions', () => {
    expect(CommandKey.safeParse(KEY).success).toBe(true);
    expect(CommandKey.safeParse('6ba7b810-9dad-11d1-80b4-00c04fd430c8').success).toBe(false);
    expect(CommandKey.safeParse('not-a-uuid').success).toBe(false);
  });
});

describe('PostMessageBody', () => {
  it('defaults addressedIds to [] and caps it at 3', () => {
    expect(PostMessageBody.parse({ commandKey: KEY, body: 'hi' }).addressedIds).toEqual([]);
    const four = [ID, ID, ID, ID];
    expect(
      PostMessageBody.safeParse({ commandKey: KEY, body: 'hi', addressedIds: four }).success,
    ).toBe(false);
  });

  it('rejects an empty body and requires the commandKey', () => {
    expect(PostMessageBody.safeParse({ commandKey: KEY, body: '   ' }).success).toBe(false);
    expect(PostMessageBody.safeParse({ body: 'hi' }).success).toBe(false);
  });

  it('INV-01 has no author or workspace field: unknown keys are stripped', () => {
    const parsed = PostMessageBody.parse({
      commandKey: KEY,
      body: 'hi',
      principalId: ID,
      workspaceId: ID,
    });
    expect(parsed).not.toHaveProperty('principalId');
    expect(parsed).not.toHaveProperty('workspaceId');
  });
});

describe('EventsQuery', () => {
  it('defaults to after 0, limit 100 and rejects limit above 500', () => {
    expect(EventsQuery.parse({})).toEqual({ after: 0, limit: 100 });
    expect(EventsQuery.parse({ after: '7', limit: '500' })).toEqual({ after: 7, limit: 500 });
    expect(EventsQuery.safeParse({ limit: '501' }).success).toBe(false);
  });
});

describe('AcceptInvitationBody', () => {
  it('requires a token and a password of at least 8 characters when given', () => {
    expect(AcceptInvitationBody.safeParse({ token: 't' }).success).toBe(true);
    expect(AcceptInvitationBody.safeParse({ token: 't', password: 'short' }).success).toBe(false);
  });
});

describe('event kinds', () => {
  it('are <subject>.<transition> with a known subject', () => {
    for (const kind of EVENT_KINDS) {
      const [subject, transition] = kind.split('.');
      expect(SubjectKind.safeParse(subject).success, kind).toBe(true);
      expect(transition, kind).toMatch(/^[a-z_]+$/);
    }
    expect(new Set(EVENT_KINDS).size).toBe(EVENT_KINDS.length);
  });
});

describe('job kinds', () => {
  it('include noop on the worker lane and the 04 kinds', () => {
    expect(JOB_LANE_OF_KIND.noop).toBe('worker');
    expect(JOB_LANE_OF_KIND['action.reconcile']).toBe('web');
    expect(JobKind.options).toHaveLength(12);
  });
});
