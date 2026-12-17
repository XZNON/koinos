import type { PrincipalRef } from '@koinos/contracts';
import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { isNotFound } from '../api/client.js';
import { useTask } from '../api/tasks.js';
import { ControlBar } from '../control/ControlBar.js';
import { JiraIssueCard } from '../jira/JiraIssueCard.js';
import { attribute } from '../lib/attribution.js';
import { Callout } from '../tasks/Callout.js';
import {
  AssignForm,
  DependencyList,
  JiraLinkForm,
  ReportForm,
  ReviewActions,
  SimpleAction,
} from '../tasks/TaskForms.js';
import {
  queuedLine,
  statusLabel,
  statusTone,
  taskActions,
  waitingBanner,
} from '../tasks/task-view.js';
import { AttemptsPanel } from '../tasks/AttemptsPanel.js';
import { PageSubjectNote } from '../judgments/SubjectNote.js';
import { InfoTip } from '../help/index.js';
import { Avatar, Badge, Panel, type AvatarKind } from '../ui/index.js';
import { NotFound } from './NotFound.js';

const AVATAR: Record<PrincipalRef['kind'], AvatarKind> = {
  user: 'person',
  agent: 'agent',
  external_agent: 'agent',
  system: 'system',
};

function Person({ p }: { p: PrincipalRef }) {
  const who = attribute(p);
  return (
    <span className="inline-flex items-center gap-2">
      <Avatar name={who.name} id={p.id} kind={AVATAR[p.kind]} size={24} />
      <span>{who.name}</span>
      {who.labels.map((l) => (
        <Badge key={l}>{l}</Badge>
      ))}
    </span>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-xs font-medium text-ink-muted">{label}</dt>
      <dd className="text-ink-strong">{children}</dd>
    </div>
  );
}

/** The Task page (10 §2): status, people, expected result, result, Jira card and the viewer's actions. */
export function Task() {
  const { taskId } = useParams();
  const task = useTask(taskId ?? '');
  if (!taskId || isNotFound(task.error)) return <NotFound />;
  if (task.isError) return <p className="p-6 text-sm text-danger-ink">Could not load this task.</p>;
  if (!task.data) return <p className="p-6 text-sm text-ink-muted">Loading…</p>;
  const t = task.data;
  const actions = taskActions(t);
  // A waiting-for-input banner is the attempts panel's (it names the person and the question).
  const banner = t.waiting?.kind === 'input' ? null : waitingBanner(t);
  const recovering = t.status === 'recovering';
  const result = t.result as { summary?: string; details?: string | null } | null;

  return (
    <article className="workspace-page mx-auto flex w-full max-w-4xl flex-col gap-4 p-6 text-sm text-ink">
      <header className="flex flex-col gap-2">
        <Link
          className="inline-flex w-fit items-center gap-1 text-xs text-ink-muted transition-[color] duration-150 ease-out hover:text-ink-strong"
          to={`/rooms/${t.roomId}?panel=tasks`}
        >
          <ArrowLeft aria-hidden size={16} strokeWidth={1.5} absoluteStrokeWidth />
          Back to the room
        </Link>
        <div className="flex items-center gap-2">
          <h1 className="detail-title text-ink-strong">{t.title}</h1>
          <InfoTip screen="this page" topic="tasks">
            A task is delegated work with one accountable owner, one assignee and numbered attempts.
            Only the current attempt can change the task; a late result from an older attempt is
            kept as evidence only.
          </InfoTip>
        </div>
        <p>
          <Badge data-testid="task-status" tone={statusTone(t.status)} className="text-sm">
            {statusLabel(t.status, t.waiting)} · {t.kind}
          </Badge>
        </p>
        {t.stale && (
          <Callout tone="warning" data-testid="task-stale" className="text-xs">
            <p>
              <Badge tone="warning" className="font-semibold">
                Stale
              </Badge>{' '}
              A decision this task relies on has changed.
            </p>
            {t.staleBasis.map((b) => (
              <p key={b.decisionId}>
                Based on {b.key} v{b.revNo} · current v{b.headRevNo}
              </p>
            ))}
          </Callout>
        )}
      </header>

      <div className="overflow-hidden rounded-card shadow-border">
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
      </div>

      {t.queuedFor && (
        <Callout tone="info" role="status" data-testid="queued-for">
          {queuedLine(t.queuedFor)}
        </Callout>
      )}
      {banner && (
        <Callout tone="warning" role="status">
          {banner}
        </Callout>
      )}

      <Panel>
        <dl className="grid gap-4 sm:grid-cols-2">
          <Fact label="Owner">
            <Person p={t.owner} />
          </Fact>
          <Fact label="Assignee">
            {t.assignee ? (
              <Person p={t.assignee} />
            ) : (
              <span className="text-ink-muted">Nobody yet</span>
            )}
          </Fact>
          {t.team && <Fact label="Team">{t.team}</Fact>}
        </dl>
      </Panel>

      <Panel className="flex flex-col gap-4">
        <div>
          <p className="mb-1 text-xs font-medium text-ink-muted">Brief</p>
          <p className="whitespace-pre-wrap text-ink-strong">{t.brief}</p>
        </div>
        <div>
          <p className="mb-1 text-xs font-medium text-ink-muted">Expected result</p>
          <p className="whitespace-pre-wrap text-ink-strong">{t.expectedResult}</p>
        </div>
      </Panel>
      <PageSubjectNote roomId={t.roomId} kind="task" subjectId={t.id} />

      {result?.summary && (
        <Panel aria-label="Result" role="region" className="flex flex-col gap-1">
          <h2 className="font-semibold text-ink-strong">
            Result{t.outcome && t.outcome !== 'none' ? `: ${t.outcome}` : ''}
          </h2>
          <p className="whitespace-pre-wrap text-ink-strong">{result.summary}</p>
          {result.details && <p className="whitespace-pre-wrap text-ink-muted">{result.details}</p>}
        </Panel>
      )}

      <AttemptsPanel task={t} />

      {t.jiraIssueKey && <JiraIssueCard issueKey={t.jiraIssueKey} />}

      <DependencyList task={t} manage={actions.links} />

      <section aria-label="Actions" className="flex flex-col gap-3 empty:hidden">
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
