import type { AccountLinkDto, AccountLinkReplayDto } from '@koinos/contracts';
import { useMutation } from '@tanstack/react-query';
import { useRef } from 'react';
import { v7 } from 'uuid';
import { ApiError } from '../api/client.js';
import { useApiClient } from '../api/context.js';
import { useExternalLink } from '../lib/open-external.js';
import { isForge } from '../lib/runtime.js';

function LinkOpener({ url }: { url: string }) {
  const link = useExternalLink(url);
  return (
    <a className="underline" {...link}>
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
    <section aria-labelledby="outside-jira" className="mt-6 max-w-md">
      <h2 id="outside-jira" className="font-semibold">
        Use Koinos outside Jira
      </h2>
      <p className="mt-1 text-sm text-gray-600">
        Create a code, open the link, and sign in or create an account. The code works once and
        expires in 10 minutes.
      </p>
      {result && hasCode(result) && (
        <div className="mt-3 text-sm">
          <p>
            Your code:{' '}
            <code className="rounded bg-gray-100 px-2 py-1 text-base tracking-widest">
              {result.code}
            </code>
          </p>
          <p className="mt-1">
            <LinkOpener url={result.url} />
          </p>
        </div>
      )}
      {create.isError && (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {alreadyLinked
            ? 'You already have a Koinos account linked to this Jira site.'
            : create.error.message}
        </p>
      )}
      <button
        type="button"
        disabled={create.isPending}
        onClick={() => create.mutate()}
        className="mt-3 rounded bg-gray-900 p-2 text-sm text-white disabled:opacity-50"
      >
        {create.isPending ? 'Creating…' : result ? 'Create a new code' : 'Create a code'}
      </button>
    </section>
  );
}

/** Settings (10 §2). S11 appends personal access tokens; the Forge section is this slice's. */
export function Settings() {
  return (
    <div className="p-6">
      <h1 className="text-xl font-semibold">Settings</h1>
      {isForge ? (
        <UseOutsideJira />
      ) : (
        <p className="mt-2 text-sm text-gray-600">Nothing to set yet.</p>
      )}
    </div>
  );
}
