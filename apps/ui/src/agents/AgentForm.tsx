import type { AgentDto, RoomSummaryDto, ToolName } from '@koinos/contracts';
import { useState, type ReactNode } from 'react';
import { ApiError } from '../api/client.js';
import { useAgentTemplates, useCreateAgent, useUpdateAgent, type RoleFields } from './api.js';

const TEMPLATE_LABEL = { worker: 'Worker', reviewer: 'Reviewer' } as const;

function Field({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span>{label}</span>
      {children}
      {error && (
        <span role="alert" className="text-xs text-red-700">
          {error}
        </span>
      )}
    </label>
  );
}

/** A `validation_failed` names its field in `details.field`; it shows next to that field (10 section 4.7). */
function fieldError(err: unknown, field: string): string | undefined {
  return err instanceof ApiError && err.details?.field === field ? err.message : undefined;
}

/**
 * Add agent and Edit (10 section 4.7): template, name, duty, tools, accepts, route, team; the House form adds
 * a checklist of the House's rooms. With `agent` it edits and saves a new version.
 */
export function AgentForm(props: {
  target: { roomId: string } | { houseId: string; rooms: RoomSummaryDto[] };
  agent?: AgentDto;
  onDone: () => void;
}) {
  const { agent } = props;
  const templates = useAgentTemplates();
  const create = useCreateAgent(props.target);
  const update = useUpdateAgent(agent?.principal.id ?? '');
  const [templateKey, setTemplateKey] = useState<'worker' | 'reviewer'>(
    agent?.templateKey === 'reviewer' ? 'reviewer' : 'worker',
  );
  const template = templates.data?.templates.find((t) => t.key === templateKey);
  const [name, setName] = useState(agent?.principal.displayName ?? '');
  const [duty, setDuty] = useState(agent?.duty ?? '');
  const [tools, setTools] = useState<ToolName[] | null>(
    agent ? (agent.toolGrant as ToolName[]) : null,
  );
  const [accepts, setAccepts] = useState<string[] | null>(agent ? agent.accepts : null);
  const [route, setRoute] = useState(agent?.modelRoute ?? '');
  const [team, setTeam] = useState(agent?.team ?? '');
  const [roomIds, setRoomIds] = useState<string[]>([]);
  const [saved, setSaved] = useState<string | null>(null);
  if (!templates.data || !template) return <p className="text-sm text-gray-500">Loading…</p>;

  const toolSet = tools ?? template.toolGrant;
  const acceptSet = accepts ?? template.accepts;
  const routeValue = route || template.modelRoute;
  const mutation = agent ? update : create;
  const error = mutation.error;
  const toggle = <T extends string>(list: T[], v: T, on: boolean): T[] =>
    on ? [...list, v] : list.filter((x) => x !== v);

  const submit = (): void => {
    const fields: RoleFields = {
      templateKey,
      name,
      duty,
      toolGrant: toolSet,
      accepts: acceptSet as RoleFields['accepts'],
      modelRoute: routeValue,
      ...(team.trim() ? { team: team.trim() } : {}),
    };
    if (agent) {
      update.mutate(
        {
          version: agent.version,
          name,
          duty,
          toolGrant: toolSet,
          accepts: acceptSet as RoleFields['accepts'],
          modelRoute: routeValue,
          team: team.trim() || null,
        },
        {
          onSuccess: (a) => {
            setSaved(
              `Saved as version ${a.version} · runs already started keep version ${agent.version}`,
            );
          },
        },
      );
    } else {
      create.mutate({ ...fields, roomIds }, { onSuccess: props.onDone });
    }
  };

  return (
    <form
      data-testid="agent-form"
      className="mt-2 flex flex-col gap-2 rounded border border-gray-200 p-2"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {!agent && (
        <Field label="Template">
          <select
            className="rounded border border-gray-300 p-1"
            value={templateKey}
            onChange={(e) => {
              setTemplateKey(e.target.value as 'worker' | 'reviewer');
              setTools(null);
              setAccepts(null);
              setRoute('');
            }}
          >
            {templates.data.templates.map((t) => (
              <option key={t.key} value={t.key}>
                {TEMPLATE_LABEL[t.key]}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field label="Name" error={fieldError(error, 'name')}>
        <input
          className="rounded border border-gray-300 p-1"
          maxLength={40}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field label="What is this agent for?" error={fieldError(error, 'duty')}>
        <textarea
          className="rounded border border-gray-300 p-1"
          maxLength={2000}
          value={duty}
          onChange={(e) => setDuty(e.target.value)}
        />
      </Field>
      <fieldset>
        <legend className="text-sm">Tools</legend>
        {template.toolGrant.map((tool) => (
          <label key={tool} className="mr-3 text-xs">
            <input
              type="checkbox"
              checked={toolSet.includes(tool)}
              onChange={(e) => setTools(toggle(toolSet, tool, e.target.checked))}
            />{' '}
            {tool}
          </label>
        ))}
        {fieldError(error, 'toolGrant') && (
          <span role="alert" className="text-xs text-red-700">
            {fieldError(error, 'toolGrant')}
          </span>
        )}
      </fieldset>
      <fieldset>
        <legend className="text-sm">Accepts</legend>
        {template.accepts.map((kind) => (
          <label key={kind} className="mr-3 text-xs">
            <input
              type="checkbox"
              checked={acceptSet.includes(kind)}
              onChange={(e) => setAccepts(toggle(acceptSet, kind, e.target.checked))}
            />{' '}
            {kind}
          </label>
        ))}
      </fieldset>
      <Field label="Model route" error={fieldError(error, 'modelRoute')}>
        <select
          className="rounded border border-gray-300 p-1"
          value={routeValue}
          onChange={(e) => setRoute(e.target.value)}
        >
          {templates.data.routes.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Team (optional)">
        <input
          className="rounded border border-gray-300 p-1"
          maxLength={40}
          value={team}
          onChange={(e) => setTeam(e.target.value)}
        />
      </Field>
      {!agent && 'houseId' in props.target && (
        <fieldset>
          <legend className="text-sm">Rooms</legend>
          {props.target.rooms
            .filter((r) => r.access === 'direct')
            .map((r) => (
              <label key={r.id} className="mr-3 text-xs">
                <input
                  type="checkbox"
                  checked={roomIds.includes(r.id)}
                  onChange={(e) => setRoomIds(toggle(roomIds, r.id, e.target.checked))}
                />{' '}
                {r.name}
              </label>
            ))}
        </fieldset>
      )}
      {error && !(error instanceof ApiError && error.details?.field) && (
        <p role="alert" className="text-xs text-red-700">
          {error.message}
        </p>
      )}
      {saved && <p className="text-xs text-green-800">{saved}</p>}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={mutation.isPending || !name.trim() || !duty.trim()}
          className="rounded bg-gray-900 px-3 py-1 text-white disabled:opacity-50"
        >
          {agent ? 'Save' : 'Create agent'}
        </button>
        <button type="button" className="underline" onClick={props.onDone}>
          Close
        </button>
      </div>
    </form>
  );
}
