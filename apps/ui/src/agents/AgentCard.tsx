import type { AgentDto, RoomSummaryDto } from '@koinos/contracts';
import { useState, type ReactNode } from 'react';
import { attribute } from '../lib/attribution.js';
import { Avatar, Badge, Button, Card } from '../ui/index.js';
import { AgentForm } from './AgentForm.js';
import { useRetireAgent, useSetAgentRooms } from './api.js';
import { acceptInfo, routeInfo, toolInfo } from './labels.js';

export const TEMPLATE_NAMES = {
  'room-master': 'Room master',
  worker: 'Worker',
  reviewer: 'Reviewer',
  personal: 'Personal agent',
} as const;

function Row({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex gap-3">
      <dt className="w-16 shrink-0 text-ink-muted">{term}</dt>
      <dd className="min-w-0 flex-1 text-ink">{children}</dd>
    </div>
  );
}

/** The agent card (10 section 2): name with the Agent label, the duty exactly as written, version, template, rooms. */
export function AgentCard({
  agent,
  houseRooms,
  onClose,
}: {
  agent: AgentDto;
  houseRooms?: RoomSummaryDto[];
  onClose: () => void;
}) {
  const [mode, setMode] = useState<'view' | 'edit' | 'rooms'>('view');
  const retire = useRetireAgent(agent.principal.id);
  const setRooms = useSetAgentRooms(agent.principal.id);
  const [checked, setChecked] = useState<string[]>(agent.rooms.map((r) => r.id));
  const who = attribute(agent.principal);
  const name = agent.principal.displayName;
  const route = routeInfo(agent.modelRoute);
  return (
    <Card
      role="dialog"
      aria-label={`Agent card for ${name}`}
      data-testid="agent-card"
      onKeyDown={(event) => {
        // Escape closes the card only; an open Edit form keeps its typed changes.
        const inner = (event.target as Element).closest('dialog, [data-overlay]');
        if (event.key === 'Escape' && mode !== 'edit' && !inner) onClose();
      }}
      className="mt-2 flex flex-col gap-3 p-4 text-sm"
    >
      <div className="flex items-start gap-3">
        <Avatar name={who.name} id={agent.principal.id} kind="agent" size={32} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-ink-strong">{who.name}</span>
            {who.labels.map((l) => (
              <Badge key={l}>{l}</Badge>
            ))}
            {agent.status === 'retired' && !agent.principal.helper && (
              <Badge tone="warning">retired</Badge>
            )}
          </div>
          <div className="text-xs text-ink-muted">
            {agent.createdBy
              ? `Duty written by ${agent.createdBy.displayName}`
              : `Duty from template ${TEMPLATE_NAMES[agent.templateKey]}`}
          </div>
        </div>
      </div>
      <p className="whitespace-pre-wrap text-ink-strong">{agent.duty}</p>
      <dl className="flex flex-col gap-1.5 rounded-control bg-sunken p-3 text-xs">
        <Row term="Version">{agent.version}</Row>
        <Row term="Template">{TEMPLATE_NAMES[agent.templateKey]}</Row>
        {agent.team && <Row term="Team">{agent.team}</Row>}
        <Row term="Accepts">
          {agent.accepts.length === 0
            ? 'nothing'
            : agent.accepts.map((k) => (
                <span key={k} className="mr-2 inline-block">
                  {acceptInfo(k).label} <code className="text-ink-muted">{k}</code>
                </span>
              ))}
        </Row>
        <Row term="Tools">
          <ul className="flex flex-col gap-0.5">
            {agent.toolGrant.map((t) => (
              <li key={t}>
                {toolInfo(t).label} <code className="text-ink-muted">{t}</code>
              </li>
            ))}
          </ul>
        </Row>
        <Row term="Route">
          {route.label} <code className="text-ink-muted">{agent.modelRoute}</code>
        </Row>
        {agent.task && <Row term="Task">{agent.task.title}</Row>}
        <Row term="Rooms">{agent.rooms.map((r) => r.name).join(', ') || 'none'}</Row>
        <Row term="Status">{agent.status}</Row>
      </dl>
      {mode === 'edit' && (
        <AgentForm target={{ roomId: '' }} agent={agent} onDone={() => setMode('view')} />
      )}
      {mode === 'rooms' && houseRooms && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {houseRooms
            .filter((r) => r.access === 'direct')
            .map((r) => (
              <label key={r.id} className="flex items-center gap-1.5 text-xs">
                <input
                  type="checkbox"
                  checked={checked.includes(r.id)}
                  onChange={(e) =>
                    setChecked(
                      e.target.checked ? [...checked, r.id] : checked.filter((x) => x !== r.id),
                    )
                  }
                />
                {r.name}
              </label>
            ))}
          <Button
            size="sm"
            variant="primary"
            disabled={setRooms.isPending}
            onClick={() => setRooms.mutate(checked, { onSuccess: () => setMode('view') })}
          >
            Save rooms
          </Button>
          {setRooms.error && (
            <p role="alert" className="text-xs text-danger-ink">
              {setRooms.error.message}
            </p>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {agent.viewerCan.edit && (
          <Button size="sm" onClick={() => setMode('edit')}>
            Edit
          </Button>
        )}
        {agent.viewerCan.setRooms && houseRooms && (
          <Button size="sm" onClick={() => setMode('rooms')}>
            Add to rooms
          </Button>
        )}
        {agent.viewerCan.retire && (
          <Button
            size="sm"
            variant="danger"
            disabled={retire.isPending}
            onClick={() => {
              if (
                window.confirm(
                  `Retire ${name}? It leaves every room. Tasks assigned to it need a new assignee.`,
                )
              ) {
                retire.mutate(undefined, { onSuccess: onClose });
              }
            }}
          >
            Retire
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
      {retire.error && (
        <p role="alert" className="text-xs text-danger-ink">
          {retire.error.message}
        </p>
      )}
    </Card>
  );
}
