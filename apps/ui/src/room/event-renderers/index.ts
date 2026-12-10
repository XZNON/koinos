import type { EventDto } from '@koinos/contracts';
import { attribute } from '../../lib/attribution.js';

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

/**
 * Append-only registry (11, shared-file rules): each slice registers the event kinds it can show
 * inline. Same shape as the registry S6c (#39) adds; whichever merges second keeps both entries.
 */
export const EVENT_RENDERERS: Readonly<Record<string, EventRenderer>> = {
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
};

/** The inline line for an event, or null when its kind has no renderer. */
export function renderEvent(event: EventDto, roomId: string): EventLine | null {
  return EVENT_RENDERERS[event.kind]?.(event, roomId) ?? null;
}
