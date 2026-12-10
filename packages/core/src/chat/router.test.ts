import { describe, expect, it } from 'vitest';
import { KoinosError } from '../errors.js';
import { route, routeTaskLifecycle, type RouterMessage, type RouterRoom } from './router.js';

const PERSON = 'person-1';
const MASTER = 'master-1';
const AGENT = 'agent-2';
const PERSONAL = 'personal-1';

const msg = (over: Partial<RouterMessage> = {}): RouterMessage => ({
  authorId: PERSON,
  authorKind: 'user',
  addressedIds: [],
  replyToAuthor: null,
  threadRootId: null,
  ...over,
});
const sharedRoom = (over: Partial<RouterRoom> = {}): RouterRoom => ({
  kind: 'room',
  ownerId: null,
  masterAgentId: MASTER,
  controllerId: PERSON,
  members: [
    { principalId: PERSON, kind: 'user' },
    { principalId: AGENT, kind: 'agent' },
  ],
  personalAgentId: null,
  ...over,
});
const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (err) {
    return err instanceof KoinosError ? err.code : 'other';
  }
  return 'none';
};

describe('route', () => {
  it('INV-09 unaddressed message in a shared room activates nobody', () => {
    expect(route(msg(), sharedRoom())).toEqual([]);
  });

  it('INV-09 R1 Home message by its owner activates the personal agent', () => {
    const home = sharedRoom({
      kind: 'home',
      ownerId: PERSON,
      masterAgentId: null,
      personalAgentId: PERSONAL,
    });
    expect(route(msg(), home)).toEqual([{ agentId: PERSONAL, readOnly: false }]);
  });

  it('INV-09 R1 private room of exactly one person and one agent activates that agent', () => {
    const room = sharedRoom({ kind: 'private' });
    expect(route(msg(), room)).toEqual([{ agentId: AGENT, readOnly: false }]);
  });

  it('INV-09 R1 does not apply to a private room with two people', () => {
    const room = sharedRoom({
      kind: 'private',
      members: [
        { principalId: PERSON, kind: 'user' },
        { principalId: 'person-2', kind: 'user' },
        { principalId: AGENT, kind: 'agent' },
      ],
    });
    expect(route(msg(), room)).toEqual([]);
  });

  it('INV-09 R2 addressedIds activate each named member or the master, deduplicated', () => {
    const out = route(msg({ addressedIds: [AGENT, MASTER, AGENT] }), sharedRoom());
    expect(out.map((a) => ('agentId' in a ? a.agentId : ''))).toEqual([AGENT, MASTER]);
  });

  it('INV-10 a message by someone who is not the controller is read-only', () => {
    const room = sharedRoom({ controllerId: 'someone-else' });
    expect(route(msg({ addressedIds: [MASTER] }), room)).toEqual([
      { agentId: MASTER, readOnly: true },
    ]);
  });

  it('INV-09 R2 replyToId to an agent’s message adds that agent', () => {
    const out = route(msg({ replyToAuthor: { id: AGENT, kind: 'agent' } }), sharedRoom());
    expect(out.map((a) => ('agentId' in a ? a.agentId : ''))).toEqual([AGENT]);
  });

  it('INV-09 more than 3 agents → validation_failed', () => {
    const members = ['a1', 'a2', 'a3', 'a4'].map((principalId) => ({
      principalId,
      kind: 'agent' as const,
    }));
    const room = sharedRoom({ members: [{ principalId: PERSON, kind: 'user' }, ...members] });
    expect(code(() => route(msg({ addressedIds: ['a1', 'a2', 'a3', 'a4'] }), room))).toBe(
      'validation_failed',
    );
  });

  it('INV-09 an addressed agent that is neither member nor master → validation_failed', () => {
    expect(code(() => route(msg({ addressedIds: ['stranger'] }), sharedRoom()))).toBe(
      'validation_failed',
    );
  });

  it('INV-09 agent, external_agent and system authors activate nobody even with addressedIds', () => {
    for (const authorKind of ['agent', 'external_agent', 'system'] as const) {
      expect(route(msg({ authorKind, addressedIds: [MASTER] }), sharedRoom())).toEqual([]);
    }
  });

  it('INV-09 a thread reply with no waiting task activates nobody', () => {
    expect(route(msg({ threadRootId: 'root-1' }), sharedRoom(), [])).toEqual([]);
  });

  describe('R3 (ruling 10 on #35)', () => {
    const waiting = [{ id: 'task-1', waitingMessageId: 'q-1', waitingOnPrincipalId: PERSON }];

    it('INV-09 a reply in the waiting thread by the person waited on wakes that task', () => {
      expect(route(msg({ threadRootId: 'q-1' }), sharedRoom(), waiting)).toEqual([
        { wakeTaskId: 'task-1' },
      ]);
    });

    it('INV-09 R3 goes before R1 and R2: it wakes the task and nobody else', () => {
      const out = route(
        msg({
          threadRootId: 'q-1',
          addressedIds: [AGENT],
          replyToAuthor: { id: AGENT, kind: 'agent' },
        }),
        sharedRoom(),
        waiting,
      );
      expect(out).toEqual([{ wakeTaskId: 'task-1' }]);
      const priv = sharedRoom({
        kind: 'private',
        members: [
          { principalId: PERSON, kind: 'user' },
          { principalId: AGENT, kind: 'agent' },
        ],
      });
      expect(route(msg({ threadRootId: 'q-1' }), priv, waiting)).toEqual([
        { wakeTaskId: 'task-1' },
      ]);
    });

    it('INV-09 another person in the thread wakes nothing (R1/R2 still apply)', () => {
      expect(route(msg({ authorId: 'other', threadRootId: 'q-1' }), sharedRoom(), waiting)).toEqual(
        [],
      );
      expect(
        route(
          msg({ authorId: 'other', threadRootId: 'q-1', addressedIds: [AGENT] }),
          sharedRoom(),
          waiting,
        ),
      ).toEqual([{ agentId: AGENT, readOnly: true }]);
    });

    it('INV-08 an agent or system author never wakes a task', () => {
      for (const authorKind of ['agent', 'external_agent', 'system'] as const) {
        expect(route(msg({ authorKind, threadRootId: 'q-1' }), sharedRoom(), waiting)).toEqual([]);
      }
    });

    it('INV-09 another thread, or no thread, wakes nothing', () => {
      expect(route(msg({ threadRootId: 'q-2' }), sharedRoom(), waiting)).toEqual([]);
      expect(route(msg(), sharedRoom(), waiting)).toEqual([]);
    });
  });

  it('INV-09 route is pure: the same input gives the same output and takes no I/O port', () => {
    const input = [msg({ addressedIds: [MASTER] }), sharedRoom()] as const;
    const before = JSON.stringify(input);
    expect(route(...input)).toEqual(route(...input));
    expect(JSON.stringify(input)).toBe(before);
    expect(route.length).toBeLessThanOrEqual(3);
  });
});

describe('routeTaskLifecycle (R4)', () => {
  const events = ['offer', 'accept', 'dependency_done', 'request_revision', 'ask_decided'] as const;
  it('INV-09 an internal agent assignee is activated, never read-only', () => {
    for (const e of events) {
      expect(routeTaskLifecycle(e, { id: AGENT, kind: 'agent' })).toEqual([
        { agentId: AGENT, readOnly: false },
      ]);
    }
  });
  it('INV-09 a person, an external agent or no assignee activates nobody', () => {
    for (const e of events) {
      expect(routeTaskLifecycle(e, { id: PERSON, kind: 'user' })).toEqual([]);
      expect(routeTaskLifecycle(e, { id: AGENT, kind: 'external_agent' })).toEqual([]);
      expect(routeTaskLifecycle(e, null)).toEqual([]);
    }
  });
  it('INV-09 R4 ask_decided activates the asker agent; an agent-authored message activates nobody (INV-08)', () => {
    expect(routeTaskLifecycle('ask_decided', { id: AGENT, kind: 'agent' })).toEqual([
      { agentId: AGENT, readOnly: false },
    ]);
    expect(route(msg({ authorKind: 'agent', addressedIds: [AGENT] }), sharedRoom())).toEqual([]);
  });
  it('R1 to R3 are unchanged: an unaddressed shared-room message still activates nobody', () => {
    expect(route(msg(), sharedRoom())).toEqual([]);
  });
});
