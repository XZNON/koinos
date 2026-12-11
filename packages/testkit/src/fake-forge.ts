import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createFitSigner, type FitOptions } from './forge/fit.js';
import { startFakeJira, type FakeJira } from './fakes/jira.js';

export interface FakeForge {
  url: string;
  jira: FakeJira;
  close(): Promise<void>;
}

const readBody = async (req: import('node:http').IncomingMessage): Promise<string> => {
  let raw = '';
  for await (const c of req) raw += String(c);
  return raw;
};

/**
 * The test-only Forge stand-in (S14b, D21): one HTTP server that
 * - publishes the signer's JWKS at `/.well-known/jwks.json` (web's `FORGE_JWKS_URL`);
 * - answers every other path under `/rest/` as the fake Jira (web's calls through a FIT's `apiBaseUrl`);
 * - mints Forge Invocation Tokens at `POST /fit` (a JSON `FitOptions` body, answered `{ token }`);
 * - exposes `POST /control/myself`, `POST /control/issue` and `GET /control/comments/:key` so the
 *   journey can set up Jira and read what Jira holds.
 * It signs with a key made at start; it never holds a real Forge credential.
 */
export async function startFakeForge(
  options: { port?: number; host?: string } = {},
): Promise<FakeForge> {
  const signer = await createFitSigner();
  const jira = await startFakeJira();
  const jiraUrl = new URL(jira.url);
  const json = (res: import('node:http').ServerResponse, status: number, body: unknown): void => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const server: Server = createServer((req, res) => {
    void (async () => {
      const path = new URL(req.url ?? '/', 'http://x').pathname;
      if (req.method === 'GET' && path === '/.well-known/jwks.json')
        return json(res, 200, signer.jwks());
      if (req.method === 'POST' && path === '/fit') {
        const o = JSON.parse((await readBody(req)) || '{}') as FitOptions;
        return json(res, 200, { token: await signer.sign(o) });
      }
      if (req.method === 'POST' && path === '/control/myself') {
        const b = JSON.parse(await readBody(req)) as { token: string; name: string };
        jira.setMyself(b.token, b.name);
        return json(res, 200, {});
      }
      if (req.method === 'POST' && path === '/control/issue') {
        const b = JSON.parse(await readBody(req)) as {
          key: string;
          summary: string;
          status: string;
          statusCategory: string;
        };
        jira.setIssue(b.key, b);
        return json(res, 200, {});
      }
      if (req.method === 'GET' && path.startsWith('/control/comments/')) {
        const key = decodeURIComponent(path.slice('/control/comments/'.length));
        return json(res, 200, jira.comments(key));
      }
      if (path.startsWith('/rest/')) {
        const up = httpRequest(
          {
            host: jiraUrl.hostname,
            port: jiraUrl.port,
            method: req.method,
            path: req.url,
            headers: req.headers,
          },
          (r) => {
            res.writeHead(r.statusCode ?? 502, r.headers);
            r.pipe(res);
          },
        );
        up.on('error', () => res.destroy());
        req.pipe(up);
        return;
      }
      json(res, 404, { error: 'not found' });
    })().catch(() => {
      if (!res.headersSent) res.writeHead(400).end();
    });
  });
  await new Promise<void>((resolve) =>
    server.listen(options.port ?? 0, options.host ?? '127.0.0.1', resolve),
  );
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    jira,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await jira.close();
    },
  };
}
