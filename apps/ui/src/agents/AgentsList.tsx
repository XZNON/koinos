import type { ReactNode } from 'react';
import { useState } from 'react';
import { attribute } from '../lib/attribution.js';
import { Avatar, Badge, Button, Card, SectionHeader } from '../ui/index.js';
import { IdName } from '../identity/index.js';
import { AgentCard, TEMPLATE_NAMES } from './AgentCard.js';
import { AgentForm } from './AgentForm.js';
import { useRoomAgents } from './api.js';

/**
 * Agents list of the room members panel (10 section 4.7): the master first, then the room's agents.
 * An agent is listed only here, never also among the people; `membership` adds its access and roles.
 */
export function AgentsList({
  roomId,
  membership,
}: {
  roomId: string;
  membership?: (principalId: string) => ReactNode;
}) {
  const agents = useRoomAgents(roomId);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  if (!agents.data) return null;
  const card = agents.data.items.find((a) => a.principal.id === open);
  return (
    <section aria-label="Agents" className="mt-4 flex flex-col gap-2" data-testid="agents-list">
      <SectionHeader
        title="Agents"
        description="Agents answer when addressed. Open an agent to see its duty and who wrote it."
      />
      <ul className="flex flex-col gap-2">
        {agents.data.items.map((a) => {
          const who = attribute(a.principal);
          return (
            <li key={a.principal.id} data-testid="agent-row">
              <Card className="flex flex-col gap-2 p-3 text-sm">
                <div className="flex items-start gap-2">
                  <Avatar name={who.name} id={a.principal.id} kind="agent" size={28} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        className="underline-offset-2 hover:underline"
                        onClick={() => setOpen(a.principal.id)}
                      >
                        <IdName
                          id={a.principal.id}
                          kind={a.principal.kind}
                          tag
                          className="font-medium"
                        >
                          {who.name}
                        </IdName>
                      </button>
                      {who.labels.map((l) => (
                        <Badge key={l}>{l}</Badge>
                      ))}
                      <Badge tone="accent">{TEMPLATE_NAMES[a.templateKey]}</Badge>
                      {a.team && <Badge>{a.team}</Badge>}
                    </div>
                  </div>
                </div>
                {membership?.(a.principal.id)}
              </Card>
            </li>
          );
        })}
      </ul>
      {card && <AgentCard agent={card} onClose={() => setOpen(null)} />}
      {agents.data.viewerCan.add && !adding && (
        <Button
          variant="secondary"
          size="sm"
          className="self-start"
          onClick={() => setAdding(true)}
        >
          Add agent
        </Button>
      )}
      {adding && <AgentForm target={{ roomId }} onDone={() => setAdding(false)} />}
    </section>
  );
}
