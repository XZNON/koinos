import type { PrincipalRef } from '@koinos/contracts';
import { Link, useParams } from 'react-router';
import { isNotFound } from '../api/client.js';
import { useTask } from '../api/tasks.js';
import { ControlBar } from '../control/ControlBar.js';
import { JiraIssueCard } from '../jira/JiraIssueCard.js';
import { attribute } from '../lib/attribution.js';
import {
  AssignForm,
  DependencyList,
  JiraLinkForm,
  ReportForm,
  ReviewActions,
  SimpleAction,
} from '../tasks/TaskForms.js';
import { queuedLine, statusLabel, taskActions, waitingBanner } from '../tasks/task-view.js';
import { AttemptsPanel } from '../tasks/AttemptsPanel.js';
import { PageSubjectNote } from '../judgments/SubjectNote.js';
import { NotFound } from './NotFound.js';

function Person({ p }: { p: PrincipalRef }) {
  const who = attribute(p);
  return (
    <>
      {who.name}
      {who.labels.map((l) => (
        <span key={l} className="ml-1 rounded bg-gray-100 px-1 text-xs">
          {l}
        </span>
      ))}
    </>
  );
}

/** The Task page (10 §2): status, people, expected result, result, Jira card and the viewer's actions. */
export function Task() {
  const { taskId } = useParams();
  const task = useTask(taskId ?? '');
  if (!taskId || isNotFound(task.error)) return <NotFound />;
  if (task.isError) return <p className="p-6 text-sm text-red-700">Could not load this task.</p>;
  if (!task.data) return <p className="p-6 text-sm text-gray-500">Loading…</p>;
  const t = task.data;
  const actions = taskActions(t);
  // A waiting-for-input banner is the attempts panel's (it names the person and the question).
  const banner = t.waiting?.kind === 'input' ? null : waitingBanner(t);
  const recovering = t.status === 'recovering';
  const result = t.result as { summary?: string; details?: string | null } | null;

  return (
    <article className="mx-auto flex max-w-3xl flex-col gap-4 p-6 text-sm">
      <header>
        <h1 className="text-lg font-semibold">{t.title}</h1>
        {t.stale && (
          <p data-testid="task-stale" className="text-xs">
            <span className="rounded bg-amber-100 px-1 font-medium text-amber-900">Stale</span> A
            decision this task relies on has changed.
            {t.staleBasis.map((b) => (
              <span key={b.decisionId} className="block text-gray-700">
                Based on {b.key} v{b.revNo} · current v{b.headRevNo}
              </span>
            ))}
          </p>
        )}
        <p data-testid="task-status" className="text-gray-700">
          {statusLabel(t.status, t.waiting)} · {t.kind}
        </p>
        <Link className="text-xs underline" to={`/rooms/${t.roomId}?panel=tasks`}>
          Back to the room
        </Link>
      </header>

      <ControlBar
        target={{
          kind: 'task',
          id: t.id,
          roomId: t.roomId,
          controller: t.controller,
          controlGeneration: t.controlGeneration,
          ownershipGeneration: t.ownershipGeneration,
          offerControl: t.viewerCan.offerControl,
          openHandoff: t.openHandoff,
        }}
      />

      {t.queuedFor && (
        <p role="status" data-testid="queued-for" className="rounded bg-yellow-100 p-2">
          {queuedLine(t.queuedFor)}
        </p>
      )}
      {banner && (
        <p role="status" className="rounded bg-yellow-100 p-2">
          {banner}
        </p>
      )}

      <dl className="grid grid-cols-[8rem_1fr] gap-1">
        <dt className="text-gray-500">Owner</dt>
        <dd>
          <Person p={t.owner} />
        </dd>
        <dt className="text-gray-500">Assignee</dt>
        <dd>{t.assignee ? <Person p={t.assignee} /> : 'Nobody yet'}</dd>
        <dt className="text-gray-500">Brief</dt>
        <dd className="whitespace-pre-wrap">{t.brief}</dd>
        <dt className="text-gray-500">Expected result</dt>
        <dd className="whitespace-pre-wrap">{t.expectedResult}</dd>
        {t.team && (
          <>
            <dt className="text-gray-500">Team</dt>
            <dd>{t.team}</dd>
          </>
        )}
      </dl>
      <PageSubjectNote roomId={t.roomId} kind="task" subjectId={t.id} />

      {result?.summary && (
        <section aria-label="Result" className="rounded border border-gray-200 p-3">
          <h2 className="font-medium">
            Result{t.outcome && t.outcome !== 'none' ? `: ${t.outcome}` : ''}
          </h2>
          <p className="whitespace-pre-wrap">{result.summary}</p>
          {result.details && <p className="whitespace-pre-wrap text-gray-700">{result.details}</p>}
        </section>
      )}

      <AttemptsPanel task={t} />

      {t.jiraIssueKey && <JiraIssueCard issueKey={t.jiraIssueKey} />}

      <DependencyList task={t} manage={actions.links} />

      <section aria-label="Actions" className="flex flex-col gap-3">
        {actions.assign && !recovering && <AssignForm task={t} />}
        {(actions.accept || actions.decline) && (
          <div className="flex gap-2">
            {actions.accept && <SimpleAction task={t} action="accept" label="Accept" />}
            {actions.decline && <SimpleAction task={t} action="decline" label="Decline" />}
          </div>
        )}
        {actions.report && <ReportForm task={t} />}
        {actions.acceptResult && <ReviewActions task={t} />}
        {actions.links && <JiraLinkForm task={t} />}
        {(actions.cancel || (actions.fail && !recovering)) && (
          <div className="flex gap-2">
            {actions.cancel && <SimpleAction task={t} action="cancel" label="Cancel task" />}
            {actions.fail && !recovering && (
              <SimpleAction task={t} action="fail" label="Mark failed" />
            )}
          </div>
        )}
      </section>
    </article>
  );
}
