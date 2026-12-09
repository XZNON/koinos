import type { JiraIssueDto } from '@koinos/contracts';
import { ApiError } from '../api/client.js';

/** What the Jira issue card shows (10 §6, 09 §3.1). Issue text appears only under the viewer's own Jira authority. */
export type JiraCardView =
  | { kind: 'loading' }
  | {
      kind: 'issue';
      key: string;
      summary: string;
      status: string;
      statusCategory: 'new' | 'indeterminate' | 'done';
      url: string;
    }
  /** Standalone, or no Forge user token: the key and an "Open in Jira" link only. */
  | { kind: 'link'; key: string; url: string }
  /** Jira hides the issue from this viewer (404): "Open in Jira" only, never a reason. */
  | { kind: 'hidden'; key: string; url: string | null }
  | { kind: 'unavailable' }
  | { kind: 'not_connected' };

export function jiraCardView(input: {
  key: string;
  /** The site's `/browse/<key>` URL when it is known without the read. */
  fallbackUrl?: string | null;
  data: JiraIssueDto | undefined;
  error: unknown;
}): JiraCardView {
  const { data, error, key } = input;
  if (data) {
    return 'available' in data
      ? { kind: 'link', key: data.key, url: data.url }
      : {
          kind: 'issue',
          key: data.key,
          summary: data.summary,
          status: data.status,
          statusCategory: data.statusCategory,
          url: data.url,
        };
  }
  if (error instanceof ApiError) {
    if (error.code === 'not_found') return { kind: 'hidden', key, url: input.fallbackUrl ?? null };
    // 422 means no Jira connection for this workspace (C-4); 503 means Jira was asked and failed.
    if (error.code === 'connector_unavailable' && error.status === 422) {
      return { kind: 'not_connected' };
    }
    return { kind: 'unavailable' };
  }
  if (error) return { kind: 'unavailable' };
  return { kind: 'loading' };
}
