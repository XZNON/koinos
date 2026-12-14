import type { ActionDto } from '@koinos/contracts';
import { Check } from 'lucide-react';
import { useState } from 'react';
import { useActionStep, type ActionVerb } from '../api/sends.js';
import { ApiError } from '../api/client.js';
import { isForge } from '../lib/runtime.js';
import { Badge, Button, Panel, cx, type Tone } from '../ui/index.js';
import { sendCardView, sendSteps, type CardButtonId } from './card-state.js';
import { HoldRows } from './holds/HoldRows.js';
import { SendAgainDialog } from './SendAgainDialog.js';

const VERB: Partial<Record<CardButtonId, ActionVerb>> = {
  approve: 'approve',
  confirm: 'confirm',
  cancel: 'cancel',
  check_again: 'check-again',
};

const STATE_TONE: Record<ActionDto['state'], Tone> = {
  proposed: 'info',
  dispatching: 'info',
  posted: 'success',
  failed: 'danger',
  unknown: 'warning',
  retried: 'neutral',
  cancelled: 'neutral',
};

/** Holds, approval, confirm, result: done steps carry a check, the current one a ring (and aria-current). */
function Steps({ action }: { action: ActionDto }) {
  const steps = sendSteps(action);
  if (!steps) return null;
  return (
    <ol className="flex items-center gap-1 text-xs">
      {steps.map((step, i) => (
        <li
          key={step.id}
          aria-current={step.state === 'current' ? 'step' : undefined}
          className={cx(
            'flex items-center gap-1.5',
            step.state === 'todo' ? 'text-ink-muted' : 'text-ink-strong',
            step.state === 'current' && 'font-semibold',
          )}
        >
          {i > 0 && <span aria-hidden className="mx-1 h-px w-4 bg-line" />}
          <span
            aria-hidden
            className={cx(
              'flex size-5 items-center justify-center rounded-full text-[11px] font-semibold',
              step.state === 'done' && 'bg-success-soft text-success-ink',
              step.state === 'current' && 'bg-accent text-on-accent',
              step.state === 'todo' && 'bg-sunken text-ink-muted',
            )}
          >
            {step.state === 'done' ? (
              <Check size={12} strokeWidth={2} absoluteStrokeWidth />
            ) : (
              i + 1
            )}
          </span>
          {step.label}
        </li>
      ))}
    </ol>
  );
}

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
    <Panel
      role="region"
      aria-label="Send"
      data-testid="send-card"
      data-tour="send-card"
      data-state={action.state}
      className="flex flex-col gap-3 text-sm"
    >
      <p className="flex flex-wrap items-center gap-2 font-semibold text-ink-strong">
        <span>Send to {action.target.issueKey}:</span>
        <Badge tone={STATE_TONE[action.state]} data-testid="send-status" className="text-sm">
          {view.status}
        </Badge>
      </p>
      <Steps action={action} />
      {view.lines.map((line) => (
        <p key={line} className="text-ink-muted">
          {line}
        </p>
      ))}
      <HoldRows action={action} />
      {view.buttons.length > 0 && (
        <div className="flex flex-wrap gap-2 border-t border-line pt-3">
          {view.buttons.map((b) => (
            <Button
              key={b.id}
              variant={b.id === 'approve' || b.id === 'confirm' ? 'primary' : 'secondary'}
              disabled={b.disabled || step.isPending}
              title={b.reason}
              onClick={() => click(b.id)}
            >
              {b.label}
            </Button>
          ))}
        </div>
      )}
      {hint && (
        <p role="status" className="text-ink-muted">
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
    </Panel>
  );
}
