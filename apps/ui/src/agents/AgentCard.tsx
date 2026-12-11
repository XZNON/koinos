import type { AgentDto, RoomSummaryDto } from '@koinos/contracts';
import { useState } from 'react';
import { attribute } from '../lib/attribution.js';
import { AgentForm } from './AgentForm.js';
import { useRetireAgent, useSetAgentRooms } from './api.js';

export const TEMPLATE_NAMES = {
  'room-master': 'Room master',
  worker: 'Worker',
  reviewer: 'Reviewer',
  personal: 'Personal agent',
} as const;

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
  return (
    <div
      role="dialog"
      aria-label={`Agent card for ${name}`}
      data-testid="agent-card"
      className="mt-2 rounded border border-line p-3 text-sm"
    >
      <div className="font-medium">
        {who.name} {who.labels.map((l) => `· ${l}`).join(' ')}
        {agent.status === 'retired' && !agent.principal.helper && ' · retired'}
      </div>
      <div className="mt-1 text-xs text-ink-muted">
        {agent.createdBy
          ? `Duty written by ${agent.createdBy.displayName}`
          : `Duty from template ${TEMPLATE_NAMES[agent.templateKey]}`}
      </div>
      <p className="whitespace-pre-wrap">{agent.duty}</p>
      <dl className="mt-2 text-xs text-ink">
        <div>Version {agent.version}</div>
        <div>Template {TEMPLATE_NAMES[agent.templateKey]}</div>
        {agent.team && <div>Team {agent.team}</div>}
        <div>Accepts {agent.accepts.join(', ') || 'nothing'}</div>
        <div>Tools {agent.toolGrant.join(', ')}</div>
        <div>Route {agent.modelRoute}</div>
        {agent.task && <div>Task {agent.task.title}</div>}
        <div>Rooms {agent.rooms.map((r) => r.name).join(', ') || 'none'}</div>
        <div>Status {agent.status}</div>
      </dl>
      {mode === 'edit' && (
        <AgentForm target={{ roomId: '' }} agent={agent} onDone={() => setMode('view')} />
      )}
      {mode === 'rooms' && houseRooms && (
        <div className="mt-2">
          {houseRooms
            .filter((r) => r.access === 'direct')
            .map((r) => (
              <label key={r.id} className="mr-3 text-xs">
                <input
                  type="checkbox"
                  checked={checked.includes(r.id)}
                  onChange={(e) =>
                    setChecked(
                      e.target.checked ? [...checked, r.id] : checked.filter((x) => x !== r.id),
                    )
                  }
                />{' '}
                {r.name}
              </label>
            ))}
          <button
            type="button"
            className="ml-2 underline"
            disabled={setRooms.isPending}
            onClick={() => setRooms.mutate(checked, { onSuccess: () => setMode('view') })}
          >
            Save rooms
          </button>
          {setRooms.error && (
            <p role="alert" className="text-xs text-danger">
              {setRooms.error.message}
            </p>
          )}
        </div>
      )}
      <div className="mt-2 flex gap-3">
        {agent.viewerCan.edit && (
          <button type="button" className="underline" onClick={() => setMode('edit')}>
            Edit
          </button>
        )}
        {agent.viewerCan.setRooms && houseRooms && (
          <button type="button" className="underline" onClick={() => setMode('rooms')}>
            Add to rooms
          </button>
        )}
        {agent.viewerCan.retire && (
          <button
            type="button"
            className="underline"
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
          </button>
        )}
        <button type="button" className="underline" onClick={onClose}>
          Close
        </button>
      </div>
      {retire.error && (
        <p role="alert" className="text-xs text-danger">
          {retire.error.message}
        </p>
      )}
    </div>
  );
}
