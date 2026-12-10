import { describe, expect, it } from 'vitest';
import { ApiError } from '../api/client.js';
import { jiraCardView } from './jira-card.js';

const base = { key: 'CKO-1', data: undefined, error: null };
const url = 'https://x.atlassian.net/browse/CKO-1';

describe('jiraCardView', () => {
  it('shows the issue read under the viewer token', () => {
    expect(
      jiraCardView({
        ...base,
        data: {
          key: 'CKO-1',
          summary: 'Ship',
          status: 'To Do',
          statusCategory: 'new',
          url,
          readAt: '2026-12-10T10:00:00.000Z',
        },
      }),
    ).toMatchObject({ kind: 'issue', summary: 'Ship', url });
  });

  it('standalone or without a user token shows the key and Open in Jira only', () => {
    expect(jiraCardView({ ...base, data: { key: 'CKO-1', url, available: false } })).toEqual({
      kind: 'link',
      key: 'CKO-1',
      url,
    });
  });

  it('a 404 shows only Open in Jira, with no reason and no issue text', () => {
    const error = new ApiError('not_found', 'Not found', 404);
    expect(jiraCardView({ ...base, error, fallbackUrl: url })).toEqual({
      kind: 'hidden',
      key: 'CKO-1',
      url,
    });
    expect(jiraCardView({ ...base, error })).toEqual({ kind: 'hidden', key: 'CKO-1', url: null });
  });

  it('a 503 is Jira unavailable and a 422 is not connected', () => {
    expect(
      jiraCardView({ ...base, error: new ApiError('connector_unavailable', 'x', 503) }),
    ).toEqual({ kind: 'unavailable' });
    expect(
      jiraCardView({ ...base, error: new ApiError('connector_unavailable', 'x', 422) }),
    ).toEqual({ kind: 'not_connected' });
    expect(jiraCardView({ ...base, error: new Error('network') })).toEqual({
      kind: 'unavailable',
    });
  });

  it('loads while nothing has arrived', () => {
    expect(jiraCardView({ ...base })).toEqual({ kind: 'loading' });
  });
});
