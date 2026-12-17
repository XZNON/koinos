import type { HouseDto } from '@koinos/contracts';
import { Bot } from 'lucide-react';
import { useState } from 'react';
import { attribute } from '../lib/attribution.js';
import { Avatar, Badge, Button, Card, EmptyState, SectionHeader } from '../ui/index.js';
import { AgentCard, TEMPLATE_NAMES } from './AgentCard.js';
import { AgentForm } from './AgentForm.js';

/** House agent roster (10 section 4.7): each House agent with its rooms; House admins add agents and add them to rooms. */
export function HouseRoster({ house, isHouseAdmin }: { house: HouseDto; isHouseAdmin: boolean }) {
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const card = house.agents.find((a) => a.principal.id === open);
  return (
    <div className="flex flex-col gap-3">
      <SectionHeader
        title="Agents"
        actions={
          isHouseAdmin &&
          !adding && (
            <Button variant="secondary" size="sm" onClick={() => setAdding(true)}>
              Add agent
            </Button>
          )
        }
      />
      {house.agents.length === 0 ? (
        <Card>
          <EmptyState icon={Bot} title="No agents in this House.">
            {isHouseAdmin ? 'Add an agent, then add it to rooms.' : 'A House admin can add agents.'}
          </EmptyState>
        </Card>
      ) : (
        <ul className="flex flex-col gap-2 text-sm">
          {house.agents.map((a) => {
            const who = attribute(a.principal);
            return (
              <li key={a.principal.id} data-testid="house-agent">
                <Card className="flex items-start gap-2 p-3">
                  <Avatar name={who.name} id={a.principal.id} kind="agent" size={28} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        className="font-medium text-ink-strong underline-offset-2 hover:underline"
                        onClick={() => setOpen(a.principal.id)}
                      >
                        {who.name}
                      </button>
                      {who.labels.map((l) => (
                        <Badge key={l}>{l}</Badge>
                      ))}
                      <Badge tone="accent">{TEMPLATE_NAMES[a.templateKey]}</Badge>
                    </div>
                    <p className="text-xs text-ink-muted">
                      {a.rooms.map((r) => r.name).join(', ') || 'no rooms'}
                    </p>
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
      {card && <AgentCard agent={card} houseRooms={house.rooms} onClose={() => setOpen(null)} />}

      {adding && (
        <AgentForm
          target={{ houseId: house.id, rooms: house.rooms }}
          onDone={() => setAdding(false)}
        />
      )}
    </div>
  );
}
