import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface FakeJiraIssue {
  summary: string;
  status: string;
  statusCategory: string;
  /** User tokens that may see the issue; omitted means every token with an account. */
  visibleTo?: string[];
}

export interface FakeJira {
  /** Base URL to use as `apiBaseUrl`. */
  url: string;
  /** Every request seen: method and path, never headers or bodies. */
  requests: Array<{ method: string; path: string; authorized: boolean }>;
  /** Display names by user token (`GET /rest/api/3/myself`). */
  setMyself(token: string, displayName: string): void;
  /** Make `/myself` answer this status for every token. */
  failMyself(status: number | null): void;
  /** An issue for `GET /rest/api/3/issue/:key`. */
  setIssue(key: string, issue: FakeJiraIssue): void;
  /** Tokens answered with 401 on the issue route. */
  expireToken(token: string): void;
  /** Make the issue route answer this status for every request (`429` adds `Retry-After: 7`). */
  failIssues(status: number | null): void;
  close(): Promise<void>;
}

/** A `node:http` stand-in for Jira's REST API. S6 extends it with comments. */
export async function startFakeJira(): Promise<FakeJira> {
  const names = new Map<string, string>();
  const issues = new Map<string, FakeJiraIssue>();
  const expired = new Set<string>();
  let failStatus: number | null = null;
  let issueFailStatus: number | null = null;
  const requests: FakeJira['requests'] = [];
  const server: Server = createServer((req, res) => {
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    const path = req.url ?? '';
    requests.push({ method: req.method ?? '', path, authorized: token !== undefined });
    res.setHeader('content-type', 'application/json');
    if (path.endsWith('/rest/api/3/myself')) {
      const name = token ? names.get(token) : undefined;
      if (failStatus !== null || !name) {
        res.statusCode = failStatus ?? 401;
        res.end('{}');
        return;
      }
      res.end(JSON.stringify({ accountId: 'unused', displayName: name }));
      return;
    }
    const issuePath = /\/rest\/api\/3\/issue\/([^/?]+)/.exec(path);
    if (issuePath?.[1]) {
      const key = decodeURIComponent(issuePath[1]);
      if (issueFailStatus !== null) {
        res.statusCode = issueFailStatus;
        if (issueFailStatus === 429) res.setHeader('retry-after', '7');
        res.end('{}');
        return;
      }
      if (!token || expired.has(token)) {
        res.statusCode = 401;
        res.end('{}');
        return;
      }
      const issue = issues.get(key);
      if (!issue || (issue.visibleTo && !issue.visibleTo.includes(token))) {
        res.statusCode = 404;
        res.end('{}');
        return;
      }
      res.end(
        JSON.stringify({
          key,
          fields: {
            summary: issue.summary,
            status: { name: issue.status, statusCategory: { key: issue.statusCategory } },
          },
        }),
      );
      return;
    }
    res.statusCode = 404;
    res.end('{}');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    setMyself: (token, name) => void names.set(token, name),
    failMyself: (s) => void (failStatus = s),
    setIssue: (key, issue) => void issues.set(key, issue),
    expireToken: (token) => void expired.add(token),
    failIssues: (s) => void (issueFailStatus = s),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
