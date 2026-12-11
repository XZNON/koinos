import type { Section } from '../types.js';

/** Section 1: the agent's system prompt, then its duty (pinned direction, D10) under a heading that names who wrote it (08 section 2, S16). */
export const directionSection: Section = {
  name: 'direction',
  title: 'Agent',
  pinned: true,
  build: ({ definition, audiencePrincipalIds }) => {
    const text = definition.direction
      ? `${definition.systemPrompt}\n\n${definition.dutyHeading}\n${definition.direction}`
      : definition.systemPrompt;
    return [
      {
        src: { kind: 'agent_definition', id: definition.id, revision: definition.version },
        // The definition is the agent's own configuration: readable by the whole audience.
        readers: new Set(audiencePrincipalIds),
        text,
      },
    ];
  },
};
