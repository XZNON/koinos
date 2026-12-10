import type { ActionDto } from '@koinos/contracts';
import { useState } from 'react';
import { useActionStep, type ActionVerb } from '../api/sends.js';
import { ApiError } from '../api/client.js';
import { isForge } from '../lib/runtime.js';
import { sendCardView, type CardButtonId } from './card-state.js';
import { HoldRows } from './holds/HoldRows.js';
import { SendAgainDialog } from './SendAgainDialog.js';

const VERB: Partial<Record<CardButtonId, ActionVerb>> = {
  approve: 'approve',
  confirm: 'confirm',
  cancel: 'cancel',
  check_again: 'check-again',
};

/**
 * The Send card (10 §4.4): state, lines and only the buttons `action.viewer` allows. Approving and
 * confirming are for a person; nothing here resends on its own (D19). Standalone, "Confirm in Jira"
 * and "Check in Jira" explain that the step happens inside the Jira page (09 §2.2).
 */
export function SendCard({ action, names }: { action: ActionDto; names?: Map<string, string> }) {
  const step = useActionStep(action);
  const [updatedBy, setUpdatedBy] = useState<string | undefined>();
  const [dialog, setDialog] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const view = sendCardView(action, {
    forge: isForge,
    ...(updatedBy ? { updatedBy } : {}),
    ...(names ? { names } : {}),
  });

  const run = (verb: ActionVerb) => {
    setHint(null);
    step.mutate(verb, {
      onError: (error) => {
        if (error instanceof ApiError && error.code === 'conflict') setUpdatedBy('someone else');
        else if (error instanceof ApiError && error.code === 'forge_invocation_required')
          setHint('Open this draft in the Koinos panel on the Jira issue to do this step.');
        else setHint('That did not go through. Try again.');
      },
    });
  };

  const click = (id: CardButtonId) => {
    if (id === 'send_again') return setDialog(true);
    if (id === 'confirm_in_jira' || id === 'check_in_jira')
      return setHint(
        `Open ${action.target.issueKey} in Jira and use the Koinos panel there to ${
          id === 'confirm_in_jira' ? 'confirm this send' : 'check again'
        }.`,
      );
    const verb = VERB[id];
    if (verb) run(verb);
  };

  return (
    <section
      aria-label="Send"
      data-testid="send-card"
      data-state={action.state}
      className="rounded border border-gray-300 p-3 text-sm"
    >
      <p className="font-medium">
        Send to {action.target.issueKey}: <span data-testid="send-status">{view.status}</span>
      </p>
      {view.lines.map((line) => (
        <p key={line} className="mt-1 text-gray-700">
          {line}
        </p>
      ))}
      <HoldRows action={action} />
      {view.buttons.length > 0 && (
        <div className="mt-2 flex gap-2">
          {view.buttons.map((b) => (
            <button
              key={b.id}
              type="button"
              className="rounded border border-gray-400 px-2 py-1 disabled:opacity-50"
              disabled={b.disabled || step.isPending}
              title={b.reason}
              onClick={() => click(b.id)}
            >
              {b.label}
            </button>
          ))}
        </div>
      )}
      {hint && (
        <p role="status" className="mt-2 text-gray-700">
          {hint}
        </p>
      )}
      {dialog && (
        <SendAgainDialog
          pending={step.isPending}
          onCancel={() => setDialog(false)}
          onConfirm={() => {
            run('send-again');
            setDialog(false);
          }}
        />
      )}
    </section>
  );
}
