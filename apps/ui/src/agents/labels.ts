import type { ToolName } from '@koinos/contracts';

/**
 * Plain labels for the identifiers of an agent role. Every line is taken from docs/spec: tools from
 * 07 (Tools), task kinds and the template maxima from 01 and 08 section 9, routes from 08 section 5.
 * The identifier stays visible beside the label.
 */
export interface Described {
  label: string;
  description: string;
}

export const TOOL_INFO: Record<ToolName, Described> = {
  get: {
    label: 'Read',
    description: 'Reads a message, thread, room, task, draft, decision or release it may see.',
  },
  reply: { label: 'Reply in chat', description: "Posts a reply in the room's chat." },
  save_draft: {
    label: 'Save drafts',
    description: 'Saves a new revision of a draft; it never sends anything.',
  },
  propose_decision: {
    label: 'Propose decisions',
    description: 'Proposes a decision; only a person with the decision authority role approves it.',
  },
  propose_space: {
    label: 'Propose spaces',
    description:
      'Proposes a House and rooms; a person who may create them approves, or the workspace setting allows it at once.',
  },
  delegate: {
    label: 'Delegate tasks',
    description: 'Creates a child task for another person or agent, or for a new helper.',
  },
  ask: {
    label: 'Ask another room',
    description: 'Asks an agent in another room; the answer arrives later as a release.',
  },
  request_input: {
    label: 'Ask a person for input',
    description: 'Asks a person a question in the task room and waits for the reply.',
  },
  checkpoint: {
    label: 'Save progress',
    description: 'Saves the working state of the current attempt so it can be resumed.',
  },
  report: {
    label: 'Report the result',
    description: 'Reports the result of the current attempt and ends it.',
  },
  propose_send: {
    label: 'Propose a send',
    description:
      'Proposes sending a draft to a Jira issue; only a publisher approves and confirms.',
  },
  direct_task: {
    label: 'Direct tasks',
    description:
      'Stops or restarts a task attempt (room master only); it cannot approve or reassign.',
  },
};

/** The task kinds an agent `accepts` (01: Task). */
export const ACCEPT_INFO: Record<string, Described> = {
  work: { label: 'Work', description: 'Tasks of kind work.' },
  verify: { label: 'Verify', description: 'Tasks of kind verify.' },
  ask: {
    label: 'Ask',
    description: "Questions from other agents, answered in this agent's scope as a release.",
  },
};

export const TEMPLATE_INFO: Record<string, Described> = {
  worker: { label: 'Worker', description: 'Takes tasks of kind work.' },
  reviewer: { label: 'Reviewer', description: 'Takes tasks of kind verify.' },
};

const ROUTE_INFO: Record<string, Described> = {
  'turns.default': {
    label: 'Default for agent turns',
    description: 'The model configured for agent replies and task work.',
  },
};

export function toolInfo(name: string): Described {
  return TOOL_INFO[name as ToolName] ?? { label: name, description: '' };
}

export function acceptInfo(kind: string): Described {
  return ACCEPT_INFO[kind] ?? { label: kind, description: '' };
}

/** A route is a named configuration entry that maps to a provider and a model (01: Model route). */
export function routeInfo(route: string): Described {
  return (
    ROUTE_INFO[route] ?? {
      label: route,
      description: 'A model route set in configuration; it maps to a provider and a model.',
    }
  );
}

export const TEAM_HINT =
  'Optional. A task that names a team goes only to agents with the same team or no team.';
