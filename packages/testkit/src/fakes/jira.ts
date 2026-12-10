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
  /** Account behind a user token; without it the account is the token minus a `user-token-` prefix. */
  setAccount(token: string, accountId: string): void;
  /** The comments stored on an issue, oldest first. */
  comments(issueKey: string): FakeJiraComment[];
  /** Puts a comment on the issue without a request (a competing or earlier comment). */
  seedComment(
    issueKey: string,
    comment: Omit<FakeJiraComment, 'id' | 'created'> & { created?: string },
  ): FakeJiraComment;
  /** Comment POSTs received, including failed and hung ones. */
  posts(): number;
  /** Create the comment, then destroy the socket instead of answering. */
  dropReplyAfterCreate(on?: boolean): void;
  /** Hold every comment POST unanswered for this long (ms), then close its socket; null clears. */
  hangComments(ms: number | null): void;
  /** Answer every comment route with this status (`429` adds `Retry-After: 7`); null clears. */
  failComments(status: number | null): void;
  /** Answer the comment-property route with this status (404 means "no marker"); null clears. */
  failProperties(status: number | null): void;
  /** Make the next comments' author this account instead of the token's. */
  commentAuthorOverride(accountId: string | null): void;
  close(): Promise<void>;
}

export interface FakeJiraComment {
  id: string;
  authorAccountId: string;
  /** The ADF as posted. */
  body: unknown;
  properties: Record<string, unknown>;
  created: string;
}

/** A `node:http` stand-in for Jira's REST API. S6 extends it with comments. */
export async function startFakeJira(): Promise<FakeJira> {
  const names = new Map<string, string>();
  const issues = new Map<string, FakeJiraIssue>();
  const expired = new Set<string>();
  let failStatus: number | null = null;
  let issueFailStatus: number | null = null;
  const requests: FakeJira['requests'] = [];
  const comments = new Map<string, FakeJiraComment[]>();
  const accounts = new Map<string, string>();
  let postCount = 0;
  let seq = 0;
  let dropReply = false;
  let hangMs: number | null = null;
  let commentFail: number | null = null;
  let propertyFail: number | null = null;
  let authorOverride: string | null = null;
  const sockets = new Set<import('node:net').Socket>();
  const accountOf = (token: string): string =>
    accounts.get(token) ?? token.replace(/^user-token-/, '');
  const store = (
    key: string,
    c: Omit<FakeJiraComment, 'id' | 'created'> & { created?: string },
  ) => {
    seq += 1;
    const comment: FakeJiraComment = {
      id: String(10000 + seq),
      created: c.created ?? new Date(Date.now() + seq).toISOString(),
      authorAccountId: c.authorAccountId,
      body: c.body,
      properties: c.properties,
    };
    comments.set(key, [...(comments.get(key) ?? []), comment]);
    return comment;
  };

  /** Comment routes; returns true when it answered (or deliberately never will). */
  function handleComments(
    req: import('node:http').IncomingMessage,
    res: import('node:http').ServerResponse,
    path: string,
    token: string | undefined,
  ): boolean {
    const issueComment = /\/rest\/api\/3\/issue\/([^/?]+)\/comment(?:\?(.*))?$/.exec(path);
    const property = /\/rest\/api\/3\/comment\/([^/]+)\/properties\/([^/?]+)/.exec(path);
    if (!issueComment && !property) return false;
    const deny = (status: number): true => {
      res.statusCode = status;
      if (status === 429) res.setHeader('retry-after', '7');
      res.end('{}');
      return true;
    };
    if (!token || expired.has(token)) return deny(401);
    if (property?.[1] && property[2]) {
      if (propertyFail !== null) return deny(propertyFail);
      for (const list of comments.values()) {
        const found = list.find((c) => c.id === property[1]);
        const value = found?.properties[decodeURIComponent(property[2])];
        if (value !== undefined) {
          res.end(JSON.stringify({ key: property[2], value }));
          return true;
        }
      }
      return deny(404);
    }
    const key = decodeURIComponent(issueComment?.[1] ?? '');
    if (req.method === 'POST') {
      postCount += 1;
      const chunks: Buffer[] = [];
      req.on('data', (d: Buffer) => chunks.push(d));
      req.on('end', () => {
        if (hangMs !== null) {
          setTimeout(() => res.destroy(), hangMs);
          return;
        }
        if (commentFail !== null) {
          deny(commentFail);
          return;
        }
        if (!issues.has(key)) {
          deny(404);
          return;
        }
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
          body: unknown;
          properties?: Array<{ key: string; value: unknown }>;
        };
        const created = store(key, {
          authorAccountId: authorOverride ?? accountOf(token),
          body: parsed.body,
          properties: Object.fromEntries((parsed.properties ?? []).map((p) => [p.key, p.value])),
        });
        if (dropReply) {
          res.socket?.destroy();
          return;
        }
        res.statusCode = 201;
        res.end(
          JSON.stringify({
            id: created.id,
            author: { accountId: created.authorAccountId },
            created: created.created,
            body: created.body,
          }),
        );
      });
      return true;
    }
    if (commentFail !== null) return deny(commentFail);
    if (!issues.has(key)) return deny(404);
    const q = new URLSearchParams(issueComment?.[2] ?? '');
    const startAt = Number(q.get('startAt') ?? 0);
    const max = Number(q.get('maxResults') ?? 50);
    const all = [...(comments.get(key) ?? [])].sort((a, b) => b.created.localeCompare(a.created));
    res.end(
      JSON.stringify({
        startAt,
        maxResults: max,
        total: all.length,
        comments: all.slice(startAt, startAt + max).map((c) => ({
          id: c.id,
          author: { accountId: c.authorAccountId },
          created: c.created,
          body: c.body,
          properties: Object.entries(c.properties).map(([k, value]) => ({ key: k, value })),
        })),
      }),
    );
    return true;
  }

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
    const handled = handleComments(req, res, path, token);
    if (handled) return;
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
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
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
    setAccount: (token, accountId) => void accounts.set(token, accountId),
    comments: (key) => [...(comments.get(key) ?? [])],
    seedComment: (key, c) => store(key, c),
    posts: () => postCount,
    dropReplyAfterCreate: (on = true) => void (dropReply = on),
    hangComments: (ms) => void (hangMs = ms),
    failComments: (s) => void (commentFail = s),
    failProperties: (s) => void (propertyFail = s),
    commentAuthorOverride: (a) => void (authorOverride = a),
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        for (const s of sockets) s.destroy();
      }),
  };
}
