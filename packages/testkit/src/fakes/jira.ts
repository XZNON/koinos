import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface FakeJira {
  /** Base URL to use as `apiBaseUrl`. */
  url: string;
  /** Every request seen: method and path, never headers or bodies. */
  requests: Array<{ method: string; path: string; authorized: boolean }>;
  /** Display names by user token (`GET /rest/api/3/myself`). */
  setMyself(token: string, displayName: string): void;
  /** Make `/myself` answer this status for every token. */
  failMyself(status: number | null): void;
  close(): Promise<void>;
}

/** A `node:http` stand-in for Jira's REST API. S3c and S6 extend it with issues and comments. */
export async function startFakeJira(): Promise<FakeJira> {
  const names = new Map<string, string>();
  let failStatus: number | null = null;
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
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
