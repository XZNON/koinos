import type { ActionDto } from '@koinos/contracts';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useNotifications } from '../api/places.js';
import { useJiraIssue } from '../api/queries.js';
import { useAction, useActionStep } from '../api/sends.js';
import { useExternalLink } from '../lib/open-external.js';
import { isForge } from '../lib/runtime.js';
import { SendAgainDialog } from './SendAgainDialog.js';
import { p0BarView, RESOLVED_GREEN_MS, unknownSendP0s, type P0Item } from './p0.js';

function OpenInJira({ url, label }: { url: string; label: string }) {
  const link = useExternalLink(url);
  return (
    <a className="underline" {...link}>
      {label}
    </a>
  );
}

function Bar({ item }: { item: P0Item }) {
  const action = useAction(item.actionId);
  if (!action.data) return null;
  return <BarFor action={action.data} />;
}

function BarFor({ action }: { action: ActionDto }) {
  const step = useActionStep(action);
  const issue = useJiraIssue(action.target.issueKey);
  const [dialog, setDialog] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const resolvedAt = useRef<number | null>(null);
  if (action.state === 'posted' && resolvedAt.current === null) resolvedAt.current = Date.now();
  useEffect(() => {
    if (action.state !== 'posted') return;
    const timer = setTimeout(() => setNow(Date.now()), RESOLVED_GREEN_MS + 100);
    return () => clearTimeout(timer);
  }, [action.state]);
  const view = p0BarView(action, { forge: isForge, resolvedAt: resolvedAt.current, now });
  if (!view) return null;
  return (
    <div
      role="alert"
      data-testid="p0-bar"
      className={`flex flex-wrap items-center gap-3 px-4 py-2 text-sm text-white ${
        view.tone === 'red' ? 'bg-red-700' : 'bg-green-700'
      }`}
    >
      <span>{view.text}</span>
      {view.lines.map((l) => (
        <span key={l}>{l}</span>
      ))}
      {view.button?.id === 'check_again' && (
        <button
          type="button"
          className="rounded border border-white px-2 py-0.5 disabled:opacity-50"
          disabled={step.isPending}
          onClick={() => step.mutate('check-again')}
        >
          {view.button.label}
        </button>
      )}
      {view.button?.id === 'check_in_jira' && (
        <span className="underline">{view.button.label}</span>
      )}
      {view.sendAgain && (
        <button
          type="button"
          className="rounded border border-white px-2 py-0.5"
          onClick={() => setDialog(true)}
        >
          Send again…
        </button>
      )}
      {issue.data?.url && <OpenInJira url={issue.data.url} label={view.openInJira.label} />}
      <Link className="underline" to={`/actions/${action.id}`}>
        Open the send
      </Link>
      {dialog && (
        <div className="w-full text-gray-900">
          <SendAgainDialog
            pending={step.isPending}
            onCancel={() => setDialog(false)}
            onConfirm={() => {
              step.mutate('send-again');
              setDialog(false);
            }}
          />
        </div>
      )}
    </div>
  );
}

/**
 * The P0 bar (10 §4.6) on every screen while a send's outcome is unknown. It has no dismiss: it
 * goes away only when the server resolves the notification, and turns green for 10 s first.
 */
export function P0Bar() {
  const notifications = useNotifications();
  const [seen, setSeen] = useState<P0Item[]>([]);
  const live = unknownSendP0s(notifications.data?.items ?? []);
  useEffect(() => {
    // Keep a resolved item for one more render window so the green state can show.
    setSeen((old) => {
      const merged = new Map(old.map((i) => [i.notificationId, i]));
      for (const i of live) merged.set(i.notificationId, i);
      return [...merged.values()];
    });
  }, [live.map((i) => i.notificationId).join(',')]);
  const items = seen.length > 0 ? seen : live;
  if (items.length === 0) return null;
  return (
    <div data-testid="p0-bars">
      {items.map((i) => (
        <Bar key={i.notificationId} item={i} />
      ))}
    </div>
  );
}
