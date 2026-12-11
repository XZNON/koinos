import { useState } from 'react';
import { attribute } from '../lib/attribution.js';
import { AgentCard, TEMPLATE_NAMES } from './AgentCard.js';
import { AgentForm } from './AgentForm.js';
import { useRoomAgents } from './api.js';

/** Agents list of the room members panel (10 section 4.7): the master first, then the room's agents. */
export function AgentsList({ roomId }: { roomId: string }) {
  const agents = useRoomAgents(roomId);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  if (!agents.data) return null;
  const card = agents.data.items.find((a) => a.principal.id === open);
  return (
    <section aria-label="Agents" className="mt-4" data-testid="agents-list">
      <h3 className="mb-1 font-medium">Agents</h3>
      <ul className="flex flex-col gap-1">
        {agents.data.items.map((a) => {
          const who = attribute(a.principal);
          return (
            <li key={a.principal.id} data-testid="agent-row" className="text-sm">
              <button type="button" className="underline" onClick={() => setOpen(a.principal.id)}>
                {who.name}
              </button>{' '}
              {who.labels.map((l) => `· ${l}`).join(' ')} · {TEMPLATE_NAMES[a.templateKey]}
              {a.team ? ` · ${a.team}` : ''}
            </li>
          );
        })}
      </ul>
      {card && <AgentCard agent={card} onClose={() => setOpen(null)} />}
      {agents.data.viewerCan.add && !adding && (
        <button type="button" className="mt-2 underline" onClick={() => setAdding(true)}>
          Add agent
        </button>
      )}
      {adding && <AgentForm target={{ roomId }} onDone={() => setAdding(false)} />}
    </section>
  );
}
