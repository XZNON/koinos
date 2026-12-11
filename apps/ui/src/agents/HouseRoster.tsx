import type { HouseDto } from '@koinos/contracts';
import { useState } from 'react';
import { attribute } from '../lib/attribution.js';
import { Button, SectionHeader } from '../ui/index.js';
import { AgentCard } from './AgentCard.js';
import { AgentForm } from './AgentForm.js';

/** House agent roster (10 section 4.7): each House agent with its rooms; House admins add agents and add them to rooms. */
export function HouseRoster({ house, isHouseAdmin }: { house: HouseDto; isHouseAdmin: boolean }) {
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const card = house.agents.find((a) => a.principal.id === open);
  return (
    <div className="flex flex-col gap-3">
      <SectionHeader title="Agents" />
      {house.agents.length === 0 ? (
        <p className="text-sm text-ink-muted">No agents in this House.</p>
      ) : (
        <ul className="text-sm">
          {house.agents.map((a) => {
            const who = attribute(a.principal);
            return (
              <li key={a.principal.id} data-testid="house-agent">
                <button type="button" className="underline" onClick={() => setOpen(a.principal.id)}>
                  {who.name}
                </button>{' '}
                {who.labels.map((l) => `· ${l}`).join(' ')}
                <span className="ml-2 text-xs text-ink-muted">
                  {a.rooms.map((r) => r.name).join(', ') || 'no rooms'}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {card && <AgentCard agent={card} houseRooms={house.rooms} onClose={() => setOpen(null)} />}
      {isHouseAdmin && !adding && (
        <Button variant="secondary" size="sm" onClick={() => setAdding(true)}>
          Add agent
        </Button>
      )}
      {adding && (
        <AgentForm
          target={{ houseId: house.id, rooms: house.rooms }}
          onDone={() => setAdding(false)}
        />
      )}
    </div>
  );
}
