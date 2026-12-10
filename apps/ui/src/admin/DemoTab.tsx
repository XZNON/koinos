import { useState } from 'react';
import type { FormEvent } from 'react';
import { useArmFault, useSetupDemo } from '../api/demo.js';
import { useApiClient } from '../api/context.js';
import { useSession } from '../api/queries.js';
import { isForge } from '../lib/runtime.js';

const ISSUE_KEY = /^[A-Z][A-Z0-9]+-\d+$/;

function SetupDemo() {
  const client = useApiClient();
  const setup = useSetupDemo();
  const [key, setKey] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const review = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const value = key.trim();
    if (!ISSUE_KEY.test(value)) {
      setError('Enter a Jira issue key such as CKO-1.');
      return;
    }
    if (isForge) {
      // Inside Jira the key must be readable by this person on this site (10 §7).
      setChecking(true);
      try {
        await client.jiraIssue(value);
      } catch {
        setError('That Jira issue cannot be read here.');
        return;
      } finally {
        setChecking(false);
      }
    }
    setKey(value);
    setConfirming(true);
  };

  return (
    <div className="flex max-w-md flex-col gap-3 text-sm" data-testid="demo-setup">
      <h2 className="font-medium">Set up the Codegeist demo</h2>
      <p className="text-gray-600">
        Seeds the Checkout House with the simulated people Ben and Casey and gives you the
        presenter's grants and roles.
      </p>
      {!confirming && (
        <form onSubmit={(e) => void review(e)} className="flex flex-col gap-2">
          <label className="flex flex-col gap-1">
            Jira issue key
            <input
              className="rounded border border-gray-300 p-1"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder="CKO-1"
            />
          </label>
          <button
            type="submit"
            className="self-start rounded border border-gray-300 px-2 py-1 disabled:opacity-50"
            disabled={checking}
          >
            Review setup
          </button>
        </form>
      )}
      {confirming && (
        <div role="alertdialog" aria-label="Confirm demo setup" className="rounded border p-3">
          <p className="mb-2">
            Set up the demo with {key}? This cannot be undone: the workspace stays a demo workspace.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              className="rounded bg-gray-900 px-2 py-1 text-white disabled:opacity-50"
              disabled={setup.isPending}
              onClick={() => setup.mutate(key)}
            >
              Set up demo
            </button>
            <button
              type="button"
              className="rounded border border-gray-300 px-2 py-1"
              disabled={setup.isPending}
              onClick={() => setConfirming(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      {setup.isError && (
        <p role="alert" className="text-red-700">
          {setup.error.message}
        </p>
      )}
    </div>
  );
}

function DropReply() {
  const arm = useArmFault();
  return (
    <div className="flex max-w-md flex-col gap-2 text-sm" data-testid="demo-faults">
      <h2 className="font-medium">Drop the next Jira reply</h2>
      <p className="text-gray-600">
        The next real send to Jira is made, but its reply is thrown away, so Koinos shows the "not
        sure it arrived" flow. This is an injected demo fault, not a Jira outage.
      </p>
      <button
        type="button"
        className="self-start rounded border border-gray-300 px-2 py-1 disabled:opacity-50"
        disabled={arm.isPending || arm.isSuccess}
        onClick={() => arm.mutate()}
      >
        {arm.isSuccess ? 'Armed' : 'Drop the next Jira reply'}
      </button>
      {arm.isSuccess && (
        <p role="status">Armed: the next send to Jira will lose its reply (demo fault).</p>
      )}
      {arm.isError && (
        <p role="alert" className="text-red-700">
          {arm.error.message}
        </p>
      )}
    </div>
  );
}

/** Admin `demo` tab (10 §7): setup before, "Drop the next Jira reply" after. Gated by server fields. */
export function DemoTab() {
  const session = useSession();
  const data = session.data;
  if (!data) return null;
  if (data.personaSwitchAvailable) return <DropReply />;
  if (data.demoSetupAvailable) return <SetupDemo />;
  return <p className="text-sm text-gray-600">Demo mode is not available here.</p>;
}
