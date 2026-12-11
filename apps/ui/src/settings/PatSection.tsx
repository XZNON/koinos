import { useRef, useState } from 'react';
import { v7 } from 'uuid';
import { useCreatePat, usePats, useRevokePat } from '../api/tokens.js';
import { Button, Field, Input, Panel, SectionHeader } from '../ui/index.js';
import { CopyButton } from './CopyButton.js';
import { claudeAddCommand, mcpJsonBlock } from './mcp-config.js';
import { onceTokenOf, patRowView, REPLAY_MESSAGE, type OnceToken } from './pat-rows.js';

function Snippet({ title, text }: { title: string; text: string }) {
  return (
    <div className="mt-3">
      <p className="text-sm font-medium text-ink-strong">{title}</p>
      <pre className="mt-1 overflow-x-auto overscroll-contain rounded-control bg-sunken p-2 text-xs text-ink">
        {text}
      </pre>
    </div>
  );
}

/**
 * Personal access tokens (V1-46, D23): create, list, revoke, and the MCP configuration. The secret
 * lives in this component's state only: it is shown once and gone when the screen is left.
 */
export function PatSection() {
  const pats = usePats();
  const create = useCreatePat();
  const revoke = useRevokePat();
  const [name, setName] = useState('laptop');
  const [agentName, setAgentName] = useState('Claude Code');
  const [once, setOnce] = useState<OnceToken | null>(null);
  // One commandKey per intended token: a retry after a network failure reuses it (INV-24).
  const createKey = useRef<string | null>(null);
  const now = new Date();

  function submit() {
    createKey.current ??= v7();
    create.mutate(
      { commandKey: createKey.current, name, agentName },
      {
        onSuccess: (result) => {
          createKey.current = null;
          setOnce(onceTokenOf(result));
        },
      },
    );
  }

  return (
    <section aria-labelledby="pat" className="mt-6 max-w-xl">
      <Panel className="flex flex-col gap-4">
        <div>
          <h2 id="pat" className="text-sm font-semibold text-ink-strong">
            Connect your own agent
          </h2>
          <p className="mt-0.5 text-sm text-ink-muted">
            A personal access token lets an agent such as Claude Code work in Koinos as you: it
            reads what you can read and is labelled as your agent. Revoke it any time.
          </p>
        </div>

        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Field label="Token name" className="min-w-40 flex-1">
            <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Agent name" className="min-w-40 flex-1">
            <Input
              value={agentName}
              maxLength={80}
              onChange={(e) => setAgentName(e.target.value)}
            />
          </Field>
          <Button
            type="submit"
            variant="primary"
            loading={create.isPending}
            disabled={!name.trim() || !agentName.trim()}
          >
            {create.isPending ? 'Creating…' : 'Create token'}
          </Button>
        </form>
        {create.isError && (
          <p role="alert" className="text-sm text-danger-ink">
            {create.error.message}
          </p>
        )}

        {once?.kind === 'shown' && (
          <div className="rounded-card bg-warning-soft p-3 text-sm text-warning-ink">
            <p className="font-medium">Copy your token now. It is shown only once.</p>
            <div className="mt-2 flex items-start gap-2">
              <code className="block min-w-0 flex-1 rounded-control bg-surface p-2 text-xs break-all text-ink-strong">
                {once.token}
              </code>
              <CopyButton text={once.token} />
            </div>
            <Snippet title="Claude Code" text={claudeAddCommand(once.mcpUrl, once.token)} />
            <Snippet title=".mcp.json" text={mcpJsonBlock(once.mcpUrl, once.token)} />
            <Button className="mt-3" onClick={() => setOnce(null)}>
              I have copied it
            </Button>
          </div>
        )}
        {once?.kind === 'replayed' && (
          <p role="status" className="rounded-card bg-warning-soft p-3 text-sm text-warning-ink">
            {REPLAY_MESSAGE}
          </p>
        )}

        <div>
          <SectionHeader title="Your tokens" />
          {pats.isError && (
            <p role="alert" className="mt-2 text-sm text-danger-ink">
              {pats.error.message}
            </p>
          )}
          {pats.data && pats.data.items.length === 0 && (
            <p className="mt-2 text-sm text-ink-muted">No tokens yet.</p>
          )}
          <ul className="mt-2 divide-y divide-line text-sm">
            {pats.data?.items.map((pat) => {
              const row = patRowView(pat, now);
              return (
                <li key={row.id} className="flex items-center justify-between gap-2 py-2">
                  <div>
                    <p className="font-medium text-ink-strong">
                      {row.name} <span className="font-normal text-ink-muted">({row.label})</span>
                    </p>
                    <p className="text-xs text-ink-muted">
                      {row.status === 'revoked' ? 'Revoked' : row.expires} · {row.lastUsed}
                    </p>
                  </div>
                  {row.canRevoke && (
                    <Button
                      size="sm"
                      disabled={revoke.isPending}
                      onClick={() => revoke.mutate({ id: row.id, commandKey: v7() })}
                    >
                      Revoke
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          {revoke.isError && (
            <p role="alert" className="mt-2 text-sm text-danger-ink">
              {revoke.error.message}
            </p>
          )}
        </div>
      </Panel>
    </section>
  );
}
