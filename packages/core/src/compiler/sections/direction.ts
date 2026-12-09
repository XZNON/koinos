import type { Section } from '../types.js';

/** Section 1: the agent's system prompt and pinned direction (D10), from the pinned definition version. */
export const directionSection: Section = {
  name: 'direction',
  title: 'Agent',
  pinned: true,
  build: ({ definition, audiencePrincipalIds }) => {
    const text = definition.direction
      ? `${definition.systemPrompt}\n\nDirection: ${definition.direction}`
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
