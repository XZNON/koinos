import { createServer, type Server } from 'node:http';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { mcpConnected, randomServerPassword, readListenUrl } from './serve.js';

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

async function listen(
  handler: Parameters<typeof createServer>[1] & object,
): Promise<{ url: string }> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return { url: `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}` };
}

describe('readListenUrl', () => {
  it('returns the address OpenCode prints and keeps draining the stream', async () => {
    const stream = new PassThrough();
    const found = readListenUrl(stream);
    stream.write('server listening on http://127.0.');
    stream.write('0.1:41847\nmore output\n');
    expect(await found).toBe('http://127.0.0.1:41847');
    stream.write('x'.repeat(100_000));
    stream.end();
  });

  it('returns null when the stream ends without an address', async () => {
    const stream = new PassThrough();
    const found = readListenUrl(stream);
    stream.end('Error: something\n');
    expect(await found).toBeNull();
  });
});

describe('mcpConnected', () => {
  const body = (status: string): string =>
    JSON.stringify({ location: {}, data: [{ name: 'koinos', status: { status } }] });

  it('is true only for a connected koinos entry, sends Basic auth and the directory', async () => {
    let seen: { auth?: string; url?: string } = {};
    let reply = (): [number, string] => [503, '{"error":"service_starting"}'];
    const { url } = await listen((req, res) => {
      seen = {
        url: req.url ?? '',
        ...(req.headers.authorization ? { auth: req.headers.authorization } : {}),
      };
      const [code, text] = reply();
      res.writeHead(code).end(text);
    });
    const probe = { url, password: 'pw', dir: '/runs/r 1' };
    expect(await mcpConnected(probe)).toBe(false);
    reply = () => [200, JSON.stringify({ location: {}, data: [] })];
    expect(await mcpConnected(probe)).toBe(false);
    reply = () => [200, body('pending')];
    expect(await mcpConnected(probe)).toBe(false);
    reply = () => [200, body('connected')];
    expect(await mcpConnected(probe)).toBe(true);
    expect(seen.auth).toBe(`Basic ${Buffer.from('opencode:pw').toString('base64')}`);
    expect(seen.url).toBe('/api/mcp?directory=%2Fruns%2Fr%201');
  });

  it('is false for a wrong password (401), a server that is not there and another server name', async () => {
    const { url } = await listen((_req, res) => res.writeHead(401).end());
    expect(await mcpConnected({ url, password: 'x', dir: '/d' })).toBe(false);
    expect(await mcpConnected({ url: 'http://127.0.0.1:1', password: 'x', dir: '/d' })).toBe(false);
    const other = await listen((_req, res) =>
      res
        .writeHead(200)
        .end(JSON.stringify({ data: [{ name: 'other', status: { status: 'connected' } }] })),
    );
    expect(await mcpConnected({ url: other.url, password: 'x', dir: '/d' })).toBe(false);
  });
});

describe('randomServerPassword', () => {
  it('is long and different every time', () => {
    const a = randomServerPassword();
    expect(a.length).toBeGreaterThanOrEqual(32);
    expect(randomServerPassword()).not.toBe(a);
  });
});
