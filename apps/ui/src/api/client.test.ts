import { describe, expect, it } from 'vitest';
import { ApiError, createFetchClient, isNotFound } from './client.js';

const ID = '0190a000-0000-7000-8000-000000000001';
const KEY = '0190a000-0000-7000-8000-0000000000aa';
const principal = { id: ID, kind: 'user', displayName: 'Asha', simulated: false, actsFor: null };
const workspace = { id: ID, name: 'Acme', origin: 'standalone', demoMode: false };
const session = {
  actor: principal,
  realPrincipal: principal,
  workspace,
  isAdmin: true,
  homeRoomId: ID,
  workspaces: [workspace],
  personaSwitchAvailable: false,
  demoSetupAvailable: false,
};
const message = {
  id: ID,
  roomId: ID,
  seq: 1,
  author: principal,
  realPrincipalId: ID,
  threadRootId: null,
  replyToId: null,
  body: 'hi',
  addressedIds: [],
  runId: null,
  publicationId: null,
  createdAt: '2026-12-10T10:00:00.000Z',
};

interface Call {
  url: string;
  init: RequestInit;
}

function mock(status: number, json?: unknown) {
  const calls: Call[] = [];
  const fetchMock: typeof fetch = (input, init) => {
    calls.push({ url: input as string, init: init ?? {} });
    return Promise.resolve(
      new Response(json === undefined ? null : JSON.stringify(json), { status }),
    );
  };
  return { client: createFetchClient({ fetch: fetchMock }), calls };
}

const headerOf = (call: Call | undefined, name: string) =>
  (call?.init.headers as Record<string, string> | undefined)?.[name];

describe('ApiClient (fetch) S3c routes', () => {
  it('createAccountLink posts the commandKey and accepts the code or a secret-free replay', async () => {
    const fresh = mock(201, {
      code: 'ABCD1234',
      url: 'https://k.test/link#ABCD1234',
      expiresAt: '2026-12-10T10:10:00.000Z',
    });
    const out = await fresh.client.createAccountLink(KEY);
    expect(out).toMatchObject({ code: 'ABCD1234' });
    expect(fresh.calls[0]?.url).toBe('/api/v1/account-links');
    expect(JSON.parse(fresh.calls[0]?.init.body as string)).toEqual({ commandKey: KEY });
    const replay = mock(201, { expiresAt: '2026-12-10T10:10:00.000Z' });
    expect(await replay.client.createAccountLink(KEY)).toEqual({
      expiresAt: '2026-12-10T10:10:00.000Z',
    });
  });

  it('switchWorkspace posts the workspace id', async () => {
    const { client, calls } = mock(200, session);
    await client.switchWorkspace(ID);
    expect(calls[0]?.url).toBe('/api/v1/auth/workspace');
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({ workspaceId: ID });
  });

  it('jiraIssue reads both DTO shapes and maps 404 and 503 to typed errors', async () => {
    const ok = mock(200, {
      key: 'CKO-1',
      summary: 's',
      status: 'To Do',
      statusCategory: 'new',
      url: 'https://x.atlassian.net/browse/CKO-1',
      readAt: '2026-12-10T10:00:00.000Z',
    });
    expect(await ok.client.jiraIssue('CKO-1')).toMatchObject({ summary: 's' });
    expect(ok.calls[0]?.url).toBe('/api/v1/jira/issues/CKO-1');
    const none = mock(200, {
      key: 'CKO-1',
      url: 'https://x.atlassian.net/browse/CKO-1',
      available: false,
    });
    expect(await none.client.jiraIssue('CKO-1')).toMatchObject({ available: false });
    const gone = mock(404, { error: { code: 'not_found', message: 'Not found' } });
    await expect(gone.client.jiraIssue('CKO-1')).rejects.toMatchObject({ code: 'not_found' });
    const down = mock(503, {
      error: { code: 'connector_unavailable', message: 'Jira is unavailable' },
    });
    await expect(down.client.jiraIssue('CKO-1')).rejects.toMatchObject({
      code: 'connector_unavailable',
      status: 503,
    });
  });
});

describe('ApiClient (fetch)', () => {
  it('sends credentials on every call and the CSRF header on mutations only', async () => {
    const read = mock(200, session);
    await read.client.session();
    expect(read.calls[0]?.init.credentials).toBe('include');
    expect(headerOf(read.calls[0], 'X-Koinos-Csrf')).toBeUndefined();

    const write = mock(200, session);
    await write.client.signIn({ email: 'a@b.c', password: 'pw' });
    expect(write.calls[0]?.init.credentials).toBe('include');
    expect(write.calls[0]?.init.method).toBe('POST');
    expect(headerOf(write.calls[0], 'X-Koinos-Csrf')).toBe('1');
  });

  it('puts the commandKey in the POST body and defaults addressedIds', async () => {
    const { client, calls } = mock(201, { message, replyRequests: [] });
    const out = await client.postMessage(ID, { commandKey: KEY, body: 'hi' });
    expect(out.message.seq).toBe(1);
    expect(calls[0]?.url).toBe(`/api/v1/rooms/${ID}/messages`);
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({
      commandKey: KEY,
      body: 'hi',
      addressedIds: [],
    });
  });

  it('turns the error envelope into a typed ApiError', async () => {
    const { client } = mock(404, { error: { code: 'not_found', message: 'No access' } });
    const error: unknown = await client.getRoom(ID).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('not_found');
    expect((error as ApiError).status).toBe(404);
    expect(isNotFound(error)).toBe(true);
  });

  it('maps a non-envelope failure to the internal code', async () => {
    const { client } = mock(502);
    const error: unknown = await client.session().catch((e: unknown) => e);
    expect((error as ApiError).code).toBe('internal');
  });

  it('rejects a response that breaks the contract', async () => {
    const { client } = mock(200, { nope: true });
    await expect(client.session()).rejects.toThrow();
  });

  it('queries the feed with the plain seq cursor', async () => {
    const { client, calls } = mock(200, { items: [], lastSeq: 0, hasMore: false });
    await client.events(ID, 7);
    expect(calls[0]?.url).toBe(`/api/v1/rooms/${ID}/events?after=7`);
  });

  it('treats 204 as success without a body', async () => {
    const { client } = mock(204);
    await expect(client.signOut()).resolves.toBeUndefined();
  });
});
