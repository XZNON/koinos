import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './client.js';
import { type InvokeRemote, createForgeClient } from './forge-client.js';
import { createPersonaStore } from './persona-store.js';

// The real module would reach for the Forge iframe bridge; the client takes `invokeRemote` injected.
vi.mock('@forge/bridge', () => ({ invokeRemote: vi.fn() }));

const ID = '0190a000-0000-7000-8000-000000000001';
const KEY = '0190a000-0000-7000-8000-0000000000aa';
const principal = { id: ID, kind: 'user', displayName: 'Asha', simulated: false, actsFor: null };
const workspace = { id: ID, name: 'Acme', origin: 'forge', demoMode: false };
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

function setup(status: number, body?: unknown) {
  const calls: Parameters<InvokeRemote>[0][] = [];
  const invoke: InvokeRemote = (input) => {
    calls.push(input);
    return Promise.resolve({ status, body });
  };
  return { client: createForgeClient(invoke), calls };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ApiClient (Forge invokeRemote)', () => {
  it('passes path, method and body to invokeRemote under /api/v1', async () => {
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
    const { client, calls } = setup(201, { message, replyRequests: [] });
    await client.postMessage(ID, { commandKey: KEY, body: 'hi' });
    expect(calls).toEqual([
      {
        path: `/api/v1/rooms/${ID}/messages`,
        method: 'POST',
        body: { commandKey: KEY, body: 'hi', addressedIds: [] },
      },
    ]);

    const read = setup(200, session);
    await read.client.session();
    expect(read.calls).toEqual([{ path: '/api/v1/auth/session', method: 'GET' }]);
  });

  it('sends no CSRF header and no headers at all', async () => {
    const { client, calls } = setup(200, session);
    await client.session();
    for (const call of calls) expect(call).not.toHaveProperty('headers');
    expect(JSON.stringify(calls).toLowerCase()).not.toContain('csrf');
  });

  it('turns the error envelope into a typed ApiError', async () => {
    const { client } = setup(404, { error: { code: 'not_found', message: 'No access' } });
    const error: unknown = await client.getRoom(ID).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('not_found');
    expect((error as ApiError).status).toBe(404);
  });

  it('maps a response without an envelope to the internal code', async () => {
    const { client } = setup(502);
    const error: unknown = await client.session().catch((e: unknown) => e);
    expect((error as ApiError).code).toBe('internal');
  });

  it('fails closed when invokeRemote returns an error object without a status', async () => {
    const invoke = (() => Promise.resolve({ code: 'FORGE_ERR', message: 'boom' })) as never;
    const client = createForgeClient(invoke);
    const error: unknown = await client.session().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('internal');
  });

  it('a failed response on a route without a response schema is an ApiError', async () => {
    const { client } = setup(500, { error: { code: 'internal', message: 'x' } });
    await expect(client.signOut()).rejects.toBeInstanceOf(ApiError);
    const missing = createForgeClient((() => Promise.resolve({})) as never);
    await expect(missing.signOut()).rejects.toBeInstanceOf(ApiError);
  });

  it('never calls fetch (09 §5: no fetch in Custom UI)', async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error('fetch must not be called');
    });
    vi.stubGlobal('fetch', fetchSpy);
    const { client } = setup(200, session);
    await client.session();
    await client.getRoom(ID).catch(() => undefined);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('ApiClient (Forge) persona header', () => {
  const notFound = { error: { code: 'not_found', message: 'No' } };

  it('INV-29 sends X-Koinos-Act-As only while a persona is set', async () => {
    const calls: Parameters<InvokeRemote>[0][] = [];
    const invoke: InvokeRemote = (input) => {
      calls.push(input);
      return Promise.resolve({ status: 200, body: session });
    };
    const store = createPersonaStore();
    const client = createForgeClient(invoke, store);
    await client.session();
    store.set(ID);
    await client.session();
    expect(calls[0]).not.toHaveProperty('headers');
    expect(calls[1]?.headers).toEqual({ 'X-Koinos-Act-As': ID });
  });

  it('INV-29 a 404 while a persona is set clears it', async () => {
    const invoke: InvokeRemote = () => Promise.resolve({ status: 404, body: notFound });
    const store = createPersonaStore();
    store.set(ID);
    await createForgeClient(invoke, store)
      .session()
      .catch(() => undefined);
    expect(store.get()).toBeNull();
  });

  it('INV-29 a 404 with no persona leaves the store alone', async () => {
    const invoke: InvokeRemote = () => Promise.resolve({ status: 404, body: notFound });
    const store = createPersonaStore();
    let notified = 0;
    store.subscribe(() => (notified += 1));
    await createForgeClient(invoke, store)
      .session()
      .catch(() => undefined);
    expect(notified).toBe(0);
  });
});
