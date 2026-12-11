/**
 * The guided tour. `target` is a `data-tour` value; a missing target never blocks the step, the
 * text still shows. `where` says which screen the step belongs to.
 */
export type TourWhere =
  | { kind: 'path'; path: string }
  /** The first room the viewer can open, with an optional `?panel=`. */
  | { kind: 'room'; panel?: string };

export type TourStep = {
  id: string;
  title: string;
  text: string;
  target: string;
  where: TourWhere;
};

export const tourSteps: readonly TourStep[] = [
  {
    id: 'home',
    title: 'Your private room',
    text: 'Home is your own private room with your personal agent. Nothing flows into or out of it without you.',
    target: 'nav-home',
    where: { kind: 'path', path: '/home' },
  },
  {
    id: 'houses',
    title: 'Houses and rooms',
    text: 'A House is a project or group. Its rooms are listed under it; the room is where people and agents work together.',
    target: 'nav-houses',
    where: { kind: 'path', path: '/home' },
  },
  {
    id: 'composer',
    title: 'Ask an agent',
    text: "Type @ and an agent's name, or pick up to 3 agents, to get an answer. A message that addresses nobody activates no agent.",
    target: 'composer',
    where: { kind: 'room' },
  },
  {
    id: 'room-tabs',
    title: 'Room panels',
    text: "The tabs open the room's tasks, drafts, decisions, releases, members and audit trail.",
    target: 'room-tabs',
    where: { kind: 'room' },
  },
  {
    id: 'task-board',
    title: 'Delegated work',
    text: 'Delegated work lives here: one owner, one assignee and numbered attempts for each task.',
    target: 'task-board',
    where: { kind: 'room', panel: 'tasks' },
  },
  {
    id: 'send-card',
    title: 'Approval before Jira',
    text: "A send to Jira needs a publisher's approval of the exact revision. The card shows holds, approval and only the buttons you may use.",
    target: 'send-card',
    where: { kind: 'room', panel: 'drafts' },
  },
  {
    id: 'inbox',
    title: 'Notifications',
    text: 'Notifications arrive here by priority, P0 first. Offers of control and waiting work show up here too.',
    target: 'inbox',
    where: { kind: 'path', path: '/inbox' },
  },
  {
    id: 'help',
    title: 'Help',
    text: 'The Help center has guides, a glossary and search. You can restart this tour from there.',
    target: 'help',
    where: { kind: 'path', path: '/help' },
  },
];

export type RoomRef = { id: string };

/** The URL a step navigates to, or null when it needs a room and the viewer has none. */
export function stepPath(step: TourStep, rooms: readonly RoomRef[]): string | null {
  if (step.where.kind === 'path') return step.where.path;
  const room = rooms[0];
  if (!room) return null;
  return step.where.panel ? `/rooms/${room.id}?panel=${step.where.panel}` : `/rooms/${room.id}`;
}

export type TourState = { active: boolean; index: number };

export const tourIdle: TourState = { active: false, index: 0 };

export type TourAction = 'start' | 'next' | 'previous' | 'skip';

/** Next ends the tour after the last step; Previous stays on the first. */
export function tourReduce(
  state: TourState,
  action: TourAction,
  count: number = tourSteps.length,
): TourState {
  switch (action) {
    case 'start':
      return { active: true, index: 0 };
    case 'skip':
      return tourIdle;
    case 'next':
      if (!state.active) return state;
      return state.index >= count - 1 ? tourIdle : { active: true, index: state.index + 1 };
    case 'previous':
      if (!state.active) return state;
      return { active: true, index: Math.max(0, state.index - 1) };
  }
}
