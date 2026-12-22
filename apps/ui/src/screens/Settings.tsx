import type { AccountLinkDto, AccountLinkReplayDto } from '@koinos/contracts';
import { useMutation } from '@tanstack/react-query';
import { useRef } from 'react';
import { v7 } from 'uuid';
import { ApiError } from '../api/client.js';
import { useApiClient } from '../api/context.js';
import { useExternalLink } from '../lib/open-external.js';
import { isForge } from '../lib/runtime.js';
import { AppearanceSection } from '../theme/index.js';
import { PatSection } from '../settings/PatSection.js';
import { InfoTip } from '../help/index.js';
import { Button, Panel } from '../ui/index.js';

function LinkOpener({ url }: { url: string }) {
  const link = useExternalLink(url);
  return (
    <a className="text-sm font-medium text-accent-ink underline" {...link}>
      Open Koinos outside Jira
    </a>
  );
}

const hasCode = (dto: AccountLinkDto | AccountLinkReplayDto): dto is AccountLinkDto =>
  'code' in dto;

/** "Use Koinos outside Jira" (09 §2.3): a 10-minute code that joins a standalone account to this person. */
function UseOutsideJira() {
  const client = useApiClient();
  // One commandKey per click on "Create": a retry after a network failure reuses it (INV-24).
  const key = useRef<string | null>(null);
  const create = useMutation({
    mutationFn: () => {
      key.current ??= v7();
      return client.createAccountLink(key.current);
    },
    onSuccess: () => {
      key.current = null;
    },
  });
  const result = create.data;
  const alreadyLinked = create.error instanceof ApiError && create.error.code === 'already_linked';

  return (
    <section aria-labelledby="outside-jira" className="mt-6 max-w-xl">
      <Panel className="flex flex-col gap-3">
        <div>
          <h2 id="outside-jira" className="text-sm font-semibold text-ink-strong">
            Use Koinos outside Jira
          </h2>
          <p className="mt-0.5 text-sm text-ink-muted">
            Create a code, open the link, and sign in or create an account. The code works once and
            expires in 10 minutes.
          </p>
        </div>
        {result && hasCode(result) && (
          <div className="text-sm">
            <p className="text-ink">
              Your code:{' '}
              <code className="rounded-control bg-sunken px-2 py-1 text-base tracking-widest text-ink-strong">
                {result.code}
              </code>
            </p>
            <p className="mt-1">
              <LinkOpener url={result.url} />
            </p>
          </div>
        )}
        {create.isError && (
          <p role="alert" className="text-sm text-danger-ink">
            {alreadyLinked
              ? 'You already have a Koinos account linked to this Jira site.'
              : create.error.message}
          </p>
        )}
        <Button
          variant="primary"
          className="self-start"
          loading={create.isPending}
          onClick={() => create.mutate()}
        >
          {create.isPending ? 'Creating…' : result ? 'Create a new code' : 'Create a code'}
        </Button>
      </Panel>
    </section>
  );
}

/** Settings (10 §2): personal access tokens (S11) and, in Forge, linking an outside account. */
export function Settings() {
  return (
    <div className="workspace-page settings-page mx-auto w-full max-w-3xl p-6">
      <div className="flex items-center gap-2">
        <h1 className="page-title text-ink-strong">Settings</h1>
        <InfoTip screen="access tokens" topic="tokens">
          A personal access token lets your own MCP client, such as Claude Code, join as an external
          agent acting for you. The token and its configuration are shown once, and you can revoke a
          token here at any time.
        </InfoTip>
      </div>
      <AppearanceSection />
      {isForge && <UseOutsideJira />}
      <PatSection />
    </div>
  );
}
