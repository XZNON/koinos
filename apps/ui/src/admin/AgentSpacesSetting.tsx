import type { AgentSpacesMode } from '@koinos/contracts';
import { useSetAgentSpaces, useWorkspaceSettings } from '../api/spaces.js';
import { InfoTip } from '../help/index.js';
import { Panel } from '../ui/index.js';

const OPTIONS: { value: AgentSpacesMode; label: string; help: string }[] = [
  { value: 'ask', label: 'Ask', help: 'A person who may create them approves each proposal.' },
  {
    value: 'allow',
    label: 'Allow',
    help: 'Created at once for the person the agent acts for, if they may create them.',
  },
];

/** Admin · Houses: whether agents may create spaces without asking (D25). */
export function AgentSpacesSetting() {
  const settings = useWorkspaceSettings();
  const set = useSetAgentSpaces();
  const current = settings.data?.agentSpaces;
  return (
    <Panel className="flex flex-col gap-2 text-sm">
      <div className="flex items-center gap-2">
        <h2 className="font-semibold text-ink-strong">Agents can create spaces</h2>
        <InfoTip screen="agent spaces" topic="agent-spaces">
          Ask: a person approves each space an agent proposes. Allow: the rooms are created at once
          for the person the agent acts for, if they may create them.
        </InfoTip>
      </div>
      <div role="radiogroup" aria-label="Agents can create spaces" className="flex flex-col gap-1">
        {OPTIONS.map((o) => (
          <label key={o.value} className="flex items-start gap-2">
            <input
              type="radio"
              name="agent-spaces"
              checked={current === o.value}
              disabled={!settings.data || set.isPending}
              onChange={() => set.mutate({ agentSpaces: o.value })}
            />
            <span>
              <span className="font-medium text-ink-strong">{o.label}</span>
              <span className="block text-xs text-ink-muted">{o.help}</span>
            </span>
          </label>
        ))}
      </div>
      {set.isError && (
        <p role="alert" className="text-xs text-danger-ink">
          Could not save the setting.
        </p>
      )}
    </Panel>
  );
}
