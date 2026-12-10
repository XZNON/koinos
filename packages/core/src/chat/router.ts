import { MAX_ADDRESSED_AGENTS, type PrincipalKind } from '@koinos/contracts';
import { KoinosError } from '../errors.js';

/** What the router may see of the posted message. */
export interface RouterMessage {
  authorId: string;
  authorKind: PrincipalKind;
  addressedIds: readonly string[];
  /** The principal who wrote the message `replyToId` points at, when it points at one. */
  replyToAuthor: { id: string; kind: PrincipalKind } | null;
  threadRootId: string | null;
}

export interface RouterRoom {
  kind: 'home' | 'room' | 'private' | 'workroom';
  ownerId: string | null;
  masterAgentId: string | null;
  /** The room's current controller; null when none is set (the author is then read-only). */
  controllerId: string | null;
  members: readonly { principalId: string; kind: PrincipalKind }[];
  /** The owner's personal agent (Home); resolved by the caller, null when the room is not a Home. */
  personalAgentId: string | null;
}

/** A task that waits for a person's reply (R3). */
export interface WaitingTask {
  id: string;
  waitingMessageId: string;
  waitingOnPrincipalId: string;
}

export interface AgentActivation {
  agentId: string;
  /** The author is not the room's current controller (INV-10). */
  readOnly: boolean;
}

/** R3: the reply wakes a task waiting for input; no reply request is made (ruling 4 on #36). */
export interface WakeActivation {
  wakeTaskId: string;
}

export type Activation = AgentActivation | WakeActivation;

const AGENT_KINDS: readonly PrincipalKind[] = ['agent', 'external_agent'];

/**
 * Participation router (08 §1, INV-09). Pure: the same input gives the same output and nothing is
 * read or written. R3, R1 and R2 are implemented; R4 (task lifecycle) is `routeTaskLifecycle`.
 * R3 comes first (ruling 10 on #35): a reply in the waiting thread by the person waited on is
 * unambiguous and wakes only that task. Anything else activates nobody (Q-05).
 */
export function route(
  message: RouterMessage,
  room: RouterRoom,
  waitingTasks: readonly WaitingTask[] = [],
): Activation[] {
  // An agent, external agent or system author never activates anyone (INV-08).
  if (message.authorKind !== 'user') return [];
  // R3: a reply in the thread of the question, by the person the task waits for.
  if (message.threadRootId) {
    const woken = waitingTasks
      .filter(
        (w) =>
          w.waitingMessageId === message.threadRootId &&
          w.waitingOnPrincipalId === message.authorId,
      )
      .map((w) => w.id)
      .sort();
    if (woken.length > 0) return woken.map((wakeTaskId) => ({ wakeTaskId }));
  }
  const readOnly = room.controllerId !== message.authorId && room.ownerId !== message.authorId;
  const activate = (ids: readonly string[]): AgentActivation[] =>
    ids.map((agentId) => ({ agentId, readOnly }));

  // R1: a Home, or a private room of exactly one person and one agent.
  if (room.kind === 'home') {
    if (room.ownerId === message.authorId && room.personalAgentId) {
      return activate([room.personalAgentId]);
    }
    return [];
  }
  if (room.kind === 'private') {
    const people = room.members.filter((m) => m.kind === 'user');
    const agents = room.members.filter((m) => AGENT_KINDS.includes(m.kind));
    const [person] = people;
    const [agent] = agents;
    if (
      room.members.length === 2 &&
      people.length === 1 &&
      agents.length === 1 &&
      person?.principalId === message.authorId &&
      agent
    ) {
      return activate([agent.principalId]);
    }
  }

  // R2: named agents, plus the author of a message this one replies to when that is an agent.
  const named = [...message.addressedIds];
  if (message.replyToAuthor && AGENT_KINDS.includes(message.replyToAuthor.kind)) {
    named.push(message.replyToAuthor.id);
  }
  const ids = [...new Set(named)];
  if (ids.length === 0) return [];
  if (ids.length > MAX_ADDRESSED_AGENTS) {
    throw new KoinosError(
      'validation_failed',
      `A message can address at most ${MAX_ADDRESSED_AGENTS} agents`,
    );
  }
  const agentIds = new Set(
    room.members.filter((m) => AGENT_KINDS.includes(m.kind)).map((m) => m.principalId),
  );
  if (room.masterAgentId) agentIds.add(room.masterAgentId);
  if (!ids.every((id) => agentIds.has(id))) {
    throw new KoinosError(
      'validation_failed',
      'Addressed agents must be members of this room or its master',
    );
  }
  return activate(ids);
}

/** The task lifecycle events that can activate an agent (R4, 08 §1). */
export type TaskLifecycleEvent =
  'offer' | 'accept' | 'dependency_done' | 'request_revision' | 'ask_decided';

/**
 * R4 (08 §1, INV-09): a task offer or accept to an internal agent, a dependency reaching `done`,
 * a requested revision and an ask published or rejected for the asker activate the task's assignee when it is an internal agent. A person or
 * an external agent assignee activates nobody here (they work over HTTP or hold a lease, D23).
 * Pure: it never writes. A reply-request asker is woken by a new reply request instead
 * (`createAskWakeRequest`). Restart (S7) and the watcher (S9) are not routed here.
 */
export function routeTaskLifecycle(
  _event: TaskLifecycleEvent,
  assignee: { id: string; kind: PrincipalKind } | null,
): AgentActivation[] {
  if (!assignee || assignee.kind !== 'agent') return [];
  return [{ agentId: assignee.id, readOnly: false }];
}
