import type { EventDto } from '@koinos/contracts';

/** How one event kind reads inline in a room: a short line and, when it has one, where it leads. */
export interface EventLine {
  text: string;
  to?: string;
}

export type EventRenderer = (event: EventDto, roomId: string) => EventLine | null;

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
  'approval.created': (event) => ({
    text: 'A publisher approved a send',
    to: `/actions/${text(event, 'actionId') ?? event.subjectId}`,
  }),
};

/** The inline line for an event, or null when its kind has no renderer. */
export function renderEvent(event: EventDto, roomId: string): EventLine | null {
  return EVENT_RENDERERS[event.kind]?.(event, roomId) ?? null;
}
