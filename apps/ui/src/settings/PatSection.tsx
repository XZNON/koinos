import { useRef, useState } from 'react';
import { v7 } from 'uuid';
import { useCreatePat, usePats, useRevokePat } from '../api/tokens.js';
import { claudeAddCommand, mcpJsonBlock } from './mcp-config.js';
import { onceTokenOf, patRowView, REPLAY_MESSAGE, type OnceToken } from './pat-rows.js';

function Snippet({ title, text }: { title: string; text: string }) {
  return (
    <div className="mt-2">
      <p className="text-sm font-medium">{title}</p>
      <pre className="mt-1 overflow-x-auto rounded bg-gray-100 p-2 text-xs">{text}</pre>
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
      <h2 id="pat" className="font-semibold">
        Connect your own agent
      </h2>
      <p className="mt-1 text-sm text-gray-600">
        A personal access token lets an agent such as Claude Code work in Koinos as you: it reads
        what you can read and is labelled as your agent. Revoke it any time.
      </p>

      <form
        className="mt-3 flex flex-wrap items-end gap-2 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label className="flex flex-col">
          Token name
          <input
            className="rounded border p-1"
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="flex flex-col">
          Agent name
          <input
            className="rounded border p-1"
            value={agentName}
            maxLength={80}
            onChange={(e) => setAgentName(e.target.value)}
          />
        </label>
        <button
          type="submit"
          disabled={create.isPending || !name.trim() || !agentName.trim()}
          className="rounded bg-gray-900 p-2 text-white disabled:opacity-50"
        >
          {create.isPending ? 'Creating…' : 'Create token'}
        </button>
      </form>
      {create.isError && (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {create.error.message}
        </p>
      )}

      {once?.kind === 'shown' && (
        <div className="mt-3 rounded border border-amber-400 bg-amber-50 p-3 text-sm">
          <p className="font-medium">Copy your token now. It is shown only once.</p>
          <code className="mt-1 block break-all rounded bg-white p-2 text-xs">{once.token}</code>
          <Snippet title="Claude Code" text={claudeAddCommand(once.mcpUrl, once.token)} />
          <Snippet title=".mcp.json" text={mcpJsonBlock(once.mcpUrl, once.token)} />
          <button
            type="button"
            onClick={() => setOnce(null)}
            className="mt-3 rounded border p-1 text-sm"
          >
            I have copied it
          </button>
        </div>
      )}
      {once?.kind === 'replayed' && (
        <p role="status" className="mt-3 text-sm text-amber-800">
          {REPLAY_MESSAGE}
        </p>
      )}

      {pats.isError && (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {pats.error.message}
        </p>
      )}
      {pats.data && pats.data.items.length === 0 && (
        <p className="mt-3 text-sm text-gray-600">No tokens yet.</p>
      )}
      <ul className="mt-3 divide-y text-sm">
        {pats.data?.items.map((pat) => {
          const row = patRowView(pat, now);
          return (
            <li key={row.id} className="flex items-center justify-between gap-2 py-2">
              <div>
                <p className="font-medium">
                  {row.name} <span className="font-normal text-gray-600">({row.label})</span>
                </p>
                <p className="text-xs text-gray-600">
                  {row.status === 'revoked' ? 'Revoked' : row.expires} · {row.lastUsed}
                </p>
              </div>
              {row.canRevoke && (
                <button
                  type="button"
                  disabled={revoke.isPending}
                  onClick={() => revoke.mutate({ id: row.id, commandKey: v7() })}
                  className="rounded border p-1"
                >
                  Revoke
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {revoke.isError && (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {revoke.error.message}
        </p>
      )}
    </section>
  );
}
