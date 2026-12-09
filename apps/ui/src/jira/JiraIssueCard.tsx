import { useJiraIssue } from '../api/queries.js';
import { useExternalLink } from '../lib/open-external.js';
import { jiraCardView } from '../lib/jira-card.js';

function OpenInJira({ url }: { url: string }) {
  const link = useExternalLink(url);
  return (
    <a className="underline" {...link}>
      Open in Jira
    </a>
  );
}

/**
 * A Jira issue as the viewer may see it (10 §6): summary and status in Forge under the viewer's own
 * Jira authority; the key and "Open in Jira" standalone or when Jira hides the issue. Not mounted
 * by any screen yet; the Task page (S5) mounts it.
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
    <section aria-label={`Jira ${issueKey}`} className="rounded border border-gray-200 p-3 text-sm">
      {view.kind === 'loading' && <p className="text-gray-500">Loading {issueKey}…</p>}
      {view.kind === 'issue' && (
        <>
          <p className="font-medium">
            {view.key}: {view.summary}
          </p>
          <p className="text-gray-600">
            {view.status} <OpenInJira url={view.url} />
          </p>
        </>
      )}
      {view.kind === 'link' && (
        <p>
          {view.key} <OpenInJira url={view.url} />
        </p>
      )}
      {view.kind === 'hidden' && (
        <p>
          {view.key} {view.url ? <OpenInJira url={view.url} /> : null}
        </p>
      )}
      {view.kind === 'not_connected' && <p className="text-gray-600">{issueKey}</p>}
      {view.kind === 'unavailable' && (
        <p role="alert" className="text-red-700">
          Jira unavailable{' '}
          <button type="button" className="underline" onClick={() => void issue.refetch()}>
            Retry
          </button>
        </p>
      )}
    </section>
  );
}
