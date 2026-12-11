import { ExternalLink } from 'lucide-react';
import { useJiraIssue } from '../api/queries.js';
import { useExternalLink } from '../lib/open-external.js';
import { jiraCardView } from '../lib/jira-card.js';
import { Badge, Panel } from '../ui/index.js';

function OpenInJira({ url }: { url: string }) {
  const link = useExternalLink(url);
  return (
    <a
      className="inline-flex items-center gap-1 text-accent-ink underline underline-offset-2"
      {...link}
    >
      Open in Jira
      <ExternalLink aria-hidden size={16} strokeWidth={1.5} absoluteStrokeWidth />
    </a>
  );
}

function KeyChip({ children }: { children: string }) {
  return (
    <Badge tone="info" className="font-mono">
      {children}
    </Badge>
  );
}

/**
 * A Jira issue as the viewer may see it (10 §6): summary and status in Forge under the viewer's own
 * Jira authority; the key and "Open in Jira" standalone or when Jira hides the issue. Mounted
 * by the Task page.
 */
export function JiraIssueCard({ issueKey, siteUrl }: { issueKey: string; siteUrl?: string }) {
  const issue = useJiraIssue(issueKey);
  const view = jiraCardView({
    key: issueKey,
    fallbackUrl: siteUrl ? `${siteUrl.replace(/\/+$/, '')}/browse/${issueKey}` : null,
    data: issue.data,
    error: issue.error,
  });

  return (
    <Panel
      role="region"
      aria-label={`Jira ${issueKey}`}
      className="flex flex-wrap items-center gap-x-3 gap-y-1 p-3 text-sm"
    >
      {view.kind === 'loading' && <p className="text-ink-muted">Loading {issueKey}…</p>}
      {view.kind === 'issue' && (
        <>
          <p className="flex items-center gap-2 font-medium text-ink-strong">
            <KeyChip>{view.key}</KeyChip>
            <span>{view.summary}</span>
          </p>
          <p className="flex items-center gap-2 text-ink-muted">
            {view.status} <OpenInJira url={view.url} />
          </p>
        </>
      )}
      {view.kind === 'link' && (
        <p className="flex items-center gap-2">
          <KeyChip>{view.key}</KeyChip> <OpenInJira url={view.url} />
        </p>
      )}
      {view.kind === 'hidden' && (
        <p className="flex items-center gap-2">
          <KeyChip>{view.key}</KeyChip> {view.url ? <OpenInJira url={view.url} /> : null}
        </p>
      )}
      {view.kind === 'not_connected' && <KeyChip>{issueKey}</KeyChip>}
      {view.kind === 'unavailable' && (
        <p role="alert" className="text-danger-ink">
          Jira unavailable{' '}
          <button type="button" className="underline" onClick={() => void issue.refetch()}>
            Retry
          </button>
        </p>
      )}
    </Panel>
  );
}
