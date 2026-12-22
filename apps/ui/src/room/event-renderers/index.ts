import type { EventDto } from '@koinos/contracts';
import { attribute } from '../../lib/attribution.js';

/** How one event kind reads inline in a room: a short line and, when it has one, where it leads. */
export interface EventLine {
  text: string;
  to?: string;
}

/** `names` are the display names the viewer may read (room members), by principal id. */
export type EventRenderer = (
  event: EventDto,
  roomId: string,
  names?: ReadonlyMap<string, string>,
) => EventLine | null;

const text = (event: EventDto, key: string): string | null => {
  const value = event.payload[key];
  return typeof value === 'string' ? value : null;
};

const ACTION_STATES: Record<string, string> = {
  dispatching: 'is being sent',
  posted: 'was posted',
  failed: 'was refused by Jira',
  unknown: 'has an unknown outcome',
  retried: 'was sent again',
  cancelled: 'was cancelled',
  proposed: 'is waiting for a publisher',
};

/**
 * Append-only registry (11, shared-file rules): each slice registers the event kinds it can show
 * inline. Payloads carry ids and states only, so a line never repeats draft text (13).
 */
export const EVENT_RENDERERS: Readonly<Record<string, EventRenderer>> = {
  'action.proposed': (event, roomId) => {
    const artifactId = text(event, 'artifactId');
    return {
      text: 'A send was proposed',
      ...(artifactId
        ? { to: `/rooms/${roomId}/artifacts/${artifactId}` }
        : { to: `/actions/${event.subjectId}` }),
    };
  },
  'action.state_changed': (event) => {
    const to = text(event, 'to');
    return {
      text: `A send ${to ? (ACTION_STATES[to] ?? `moved to ${to}`) : 'changed'}`,
      to: `/actions/${event.subjectId}`,
    };
  },
  // A report's result card (ruling 10 on #24): who reported, labelled as an agent, and the finding.
  'task.reported': (event) => {
    const who = attribute(event.actor);
    // Same labels as a chat message: an external agent reads "Agent, External".
    const labels = event.actor.kind === 'external_agent' ? ['Agent', ...who.labels] : who.labels;
    const author = labels.length > 0 ? `${who.name} (${labels.join(', ')})` : who.name;
    const outcome = text(event, 'outcome');
    const summary = text(event, 'summary');
    return {
      text:
        `${author} reported on "${text(event, 'title') ?? 'a task'}"` +
        `${outcome && outcome !== 'none' ? `: ${outcome}` : ''}${summary ? `. ${summary}` : ''}`,
      to: `/tasks/${event.subjectId}`,
    };
  },
  'decision_revision.proposed': (event, roomId) => ({
    text: 'A decision was proposed',
    to: `/rooms/${roomId}?panel=decisions`,
  }),
  'decision_revision.approved': (event, roomId) => ({
    text: 'A decision was approved',
    to: `/rooms/${roomId}?panel=decisions`,
  }),
  'decision_revision.rejected': (event, roomId) => ({
    text: 'A decision proposal was rejected',
    to: `/rooms/${roomId}?panel=decisions`,
  }),
  'decision_revision.withdrawn': (event, roomId) => ({
    text: 'A decision proposal was withdrawn',
    to: `/rooms/${roomId}?panel=decisions`,
  }),
  // S12: judgments attach to their subject as a note or chip, never to the timeline.
  'judgment.decided': () => null,
  'judgment.dismissed': () => null,
  'hold.placed': (event) => ({
    text: 'A send was put on hold',
    to: `/actions/${text(event, 'actionId') ?? ''}`,
  }),
  'artifact.marked_stale': (event, roomId) => ({
    text: 'A draft is stale: a decision it relies on changed',
    to: `/rooms/${roomId}/artifacts/${event.subjectId}`,
  }),
  'publication.source_updated': () => ({ text: 'A released source was updated' }),
  // Ids and states only: the answer text never appears in an event line (13).
  'publication.created': (event, roomId) => ({
    text: 'An answer is waiting for release',
    to: `/rooms/${roomId}?panel=releases`,
  }),
  'publication.released': (event, roomId) => ({
    text: 'An answer was released',
    to: `/rooms/${roomId}?panel=releases`,
  }),
  'publication.rejected': (event, roomId) => ({
    text: 'An answer was not released',
    to: `/rooms/${roomId}?panel=releases`,
  }),
  'publication.withdrawn': (event, roomId) => ({
    text: 'A released answer was withdrawn',
    to: `/rooms/${roomId}?panel=releases`,
  }),
  'publication.superseded': (event, roomId) => ({
    text: 'An answer was replaced by a newer one',
    to: `/rooms/${roomId}?panel=releases`,
  }),
  'publication.clearance_granted': (event, roomId) => ({
    text: 'Clearance was granted',
    to: `/rooms/${roomId}?panel=releases`,
  }),
  // Ids and states only: no names in the payload, so the line says what happened, not to whom.
  'handoff.offered': () => ({ text: 'Control was offered', to: '/home' }),
  'handoff.state_changed': (event, _roomId, names) => {
    const to = text(event, 'to');
    if (to === 'accepted') {
      // A full transfer: name the new lead when the viewer can read the name, else say only that control changed.
      const who = names?.get(text(event, 'toPrincipalId') ?? '');
      if (!who) return { text: 'Control changed' };
      return {
        text:
          text(event, 'targetKind') === 'task'
            ? `${who} now owns a task`
            : `${who} now leads this room`,
      };
    }
    const lines: Record<string, string> = {
      active: 'A control lease started',
      pending_checkpoint: 'A transfer waits for running work',
      returned: 'Control was returned',
      revoked: 'Control was taken back',
      expired: 'A control offer or lease expired',
      declined: 'A control offer was declined',
      cancelled: 'A control offer was cancelled',
    };
    return to && lines[to] ? { text: lines[to] } : null;
  },
  'space_proposal.proposed': (_event, roomId) => ({
    text: 'An agent proposed new rooms',
    to: `/rooms/${roomId}?panel=spaces`,
  }),
  'space_proposal.approved': (event, roomId) => ({
    text:
      text(event, 'via') === 'allow' ? 'An agent set up new rooms' : 'Proposed rooms were created',
    to: `/rooms/${roomId}?panel=spaces`,
  }),
  'space_proposal.declined': (_event, roomId) => ({
    text: 'A room proposal was declined',
    to: `/rooms/${roomId}?panel=spaces`,
  }),
  'room.created': (event) =>
    text(event, 'spaceProposalId')
      ? { text: "This room was set up from an agent's proposal" }
      : null,
  'approval.created': (event) => ({
    text: 'A publisher approved a send',
    to: `/actions/${text(event, 'actionId') ?? event.subjectId}`,
  }),
};

/** The inline line for an event, or null when its kind has no renderer. */
export function renderEvent(
  event: EventDto,
  roomId: string,
  names?: ReadonlyMap<string, string>,
): EventLine | null {
  return EVENT_RENDERERS[event.kind]?.(event, roomId, names) ?? null;
}
