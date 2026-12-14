import type { AgentDto, RoomSummaryDto, ToolName } from '@koinos/contracts';
import { useId, useState } from 'react';
import { ApiError } from '../api/client.js';
import { Button, Card, Field, Input, Select, Textarea } from '../ui/index.js';
import { useAgentTemplates, useCreateAgent, useUpdateAgent, type RoleFields } from './api.js';
import { TEAM_HINT, TEMPLATE_INFO, acceptInfo, routeInfo, toolInfo } from './labels.js';

/** One checkbox: a plain label with the identifier beside it and a one-line description below. */
function CheckRow({
  label,
  code,
  description,
  checked,
  onChange,
}: {
  label: string;
  code?: string;
  description?: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col">
      <label className="flex items-center gap-2 text-sm text-ink-strong">
        <input
          type="checkbox"
          checked={checked}
          aria-describedby={description ? id : undefined}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span>{label}</span>
        {code && code !== label && <code className="text-xs text-ink-muted">{code}</code>}
      </label>
      {description && (
        <span id={id} className="pl-6 text-xs text-ink-muted">
          {description}
        </span>
      )}
    </div>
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
  const [advanced, setAdvanced] = useState(false);
  if (!templates.data || !template) return <p className="text-sm text-ink-muted">Loading…</p>;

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

  const advancedError = ['toolGrant', 'modelRoute'].some((f) => fieldError(error, f));
  const routeText = routeInfo(routeValue);

  return (
    <Card className="mt-2 p-4">
      <form
        data-testid="agent-form"
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="flex flex-col gap-3">
          {!agent && (
            <Field label="Template" hint={TEMPLATE_INFO[templateKey]?.description}>
              <Select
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
                    {TEMPLATE_INFO[t.key]?.label ?? t.key}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="Name" error={fieldError(error, 'name')}>
            <Input maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="What is this agent for?" error={fieldError(error, 'duty')}>
            <Textarea maxLength={2000} value={duty} onChange={(e) => setDuty(e.target.value)} />
          </Field>
          {!agent && 'houseId' in props.target && (
            <fieldset className="flex flex-col gap-1">
              <legend className="text-sm font-medium text-ink-strong">Rooms</legend>
              {props.target.rooms
                .filter((r) => r.access === 'direct')
                .map((r) => (
                  <CheckRow
                    key={r.id}
                    label={r.name}
                    checked={roomIds.includes(r.id)}
                    onChange={(on) => setRoomIds(toggle(roomIds, r.id, on))}
                  />
                ))}
            </fieldset>
          )}
        </div>
        <details
          className="rounded-control border border-line p-3"
          open={advanced || advancedError}
          onToggle={(e) => setAdvanced(e.currentTarget.open)}
        >
          <summary className="cursor-pointer text-sm font-medium text-ink-strong">Advanced</summary>
          <div className="mt-3 flex flex-col gap-4">
            <fieldset className="flex flex-col gap-2">
              <legend className="text-sm font-medium text-ink-strong">Tools</legend>
              {template.toolGrant.map((tool) => (
                <CheckRow
                  key={tool}
                  label={toolInfo(tool).label}
                  code={tool}
                  description={toolInfo(tool).description}
                  checked={toolSet.includes(tool)}
                  onChange={(on) => setTools(toggle(toolSet, tool, on))}
                />
              ))}
              {fieldError(error, 'toolGrant') && (
                <span role="alert" className="text-xs text-danger-ink">
                  {fieldError(error, 'toolGrant')}
                </span>
              )}
            </fieldset>
            <fieldset className="flex flex-col gap-2">
              <legend className="text-sm font-medium text-ink-strong">Accepts</legend>
              {template.accepts.map((kind) => (
                <CheckRow
                  key={kind}
                  label={acceptInfo(kind).label}
                  code={kind}
                  description={acceptInfo(kind).description}
                  checked={acceptSet.includes(kind)}
                  onChange={(on) => setAccepts(toggle(acceptSet, kind, on))}
                />
              ))}
            </fieldset>
            <Field
              label="Model route"
              hint={`${routeText.description} Identifier: ${routeValue}.`}
              error={fieldError(error, 'modelRoute')}
            >
              <Select value={routeValue} onChange={(e) => setRoute(e.target.value)}>
                {templates.data.routes.map((r) => (
                  <option key={r} value={r}>
                    {routeInfo(r).label === r ? r : `${routeInfo(r).label} (${r})`}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Team (optional)" hint={TEAM_HINT}>
              <Input maxLength={40} value={team} onChange={(e) => setTeam(e.target.value)} />
            </Field>
          </div>
        </details>
        {error && !(error instanceof ApiError && error.details?.field) && (
          <p role="alert" className="text-xs text-danger-ink">
            {error.message}
          </p>
        )}
        {saved && <p className="text-xs text-ink">{saved}</p>}
        <div className="flex gap-2">
          <Button
            type="submit"
            variant="primary"
            disabled={mutation.isPending || !name.trim() || !duty.trim()}
          >
            {agent ? 'Save' : 'Create agent'}
          </Button>
          <Button variant="ghost" onClick={props.onDone}>
            Close
          </Button>
        </div>
      </form>
    </Card>
  );
}
