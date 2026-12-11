import { TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { useArmFault, useSetupDemo } from '../api/demo.js';
import { useApiClient } from '../api/context.js';
import { useSession } from '../api/queries.js';
import { isForge } from '../lib/runtime.js';
import { Button, Field, Input, Panel } from '../ui/index.js';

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
    <Panel className="flex max-w-md flex-col gap-3 text-sm" data-testid="demo-setup">
      <h2 className="font-semibold text-ink-strong">Set up the Codegeist demo</h2>
      <p className="text-ink-muted">
        Seeds the Checkout House with the simulated people Ben and Casey and gives you the
        presenter's grants and roles.
      </p>
      {!confirming && (
        <form onSubmit={(e) => void review(e)} className="flex flex-col gap-3">
          <Field label="Jira issue key">
            <Input value={key} onChange={(e) => setKey(e.target.value)} placeholder="CKO-1" />
          </Field>
          <Button type="submit" className="self-start" loading={checking}>
            Review setup
          </Button>
        </form>
      )}
      {confirming && (
        <div
          role="alertdialog"
          aria-label="Confirm demo setup"
          className="rounded-card bg-warning-soft p-3 text-warning-ink"
        >
          <p className="mb-3 flex items-start gap-2">
            <TriangleAlert
              aria-hidden
              size={16}
              strokeWidth={2}
              absoluteStrokeWidth
              className="mt-0.5 shrink-0"
            />
            <span>
              Set up the demo with {key}? This cannot be undone: the workspace stays a demo
              workspace.
            </span>
          </p>
          <div className="flex gap-2">
            <Button variant="primary" loading={setup.isPending} onClick={() => setup.mutate(key)}>
              Set up demo
            </Button>
            <Button disabled={setup.isPending} onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="text-danger-ink">
          {error}
        </p>
      )}
      {setup.isError && (
        <p role="alert" className="text-danger-ink">
          {setup.error.message}
        </p>
      )}
    </Panel>
  );
}

function DropReply() {
  const arm = useArmFault();
  return (
    <Panel className="flex max-w-md flex-col gap-3 text-sm" data-testid="demo-faults">
      <h2 className="font-semibold text-ink-strong">Drop the next Jira reply</h2>
      <div className="flex items-start gap-2 rounded-card bg-warning-soft p-3 text-warning-ink">
        <TriangleAlert
          aria-hidden
          size={16}
          strokeWidth={2}
          absoluteStrokeWidth
          className="mt-0.5 shrink-0"
        />
        <p>
          The next real send to Jira is made, but its reply is thrown away, so Koinos shows the "not
          sure it arrived" flow. This is an injected demo fault, not a Jira outage.
        </p>
      </div>
      <Button
        className="self-start"
        disabled={arm.isPending || arm.isSuccess}
        onClick={() => arm.mutate()}
      >
        {arm.isSuccess ? 'Armed' : 'Drop the next Jira reply'}
      </Button>
      {arm.isSuccess && (
        <p role="status" className="text-ink">
          Armed: the next send to Jira will lose its reply (demo fault).
        </p>
      )}
      {arm.isError && (
        <p role="alert" className="text-danger-ink">
          {arm.error.message}
        </p>
      )}
    </Panel>
  );
}

/** Admin `demo` tab (10 §7): setup before, "Drop the next Jira reply" after. Gated by server fields. */
export function DemoTab() {
  const session = useSession();
  const data = session.data;
  if (!data) return null;
  if (data.personaSwitchAvailable) return <DropReply />;
  if (data.demoSetupAvailable) return <SetupDemo />;
  return <p className="text-sm text-ink-muted">Demo mode is not available here.</p>;
}
