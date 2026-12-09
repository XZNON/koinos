import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runCli } from '../src/cli/run.js';
import {
  api,
  commandKey,
  startApp,
  type TestApp,
  sessionOf,
  posted,
  events,
  messages,
} from './helpers.js';

let s: TestApp;

beforeAll(async () => {
  s = await startApp();
});
afterAll(async () => {
  await s.close();
});

async function cli(argv: string[]): Promise<string> {
  const out: string[] = [];
  const code = await runCli(argv, {
    stdout: (l) => out.push(l),
    stderr: () => undefined,
    env: { DATABASE_URL: s.t.url, KOINOS_PUBLIC_URL: 'http://localhost:5173' },
  });
  expect(code).toBe(0);
  return out[0] as string;
}

describe('skeleton flow (S0 Definition of Done through the API)', () => {
  it('invite, accept, two sign-ins, one post seen by both feeds in order, replay returns the same message', async () => {
    const workspaceId = await cli(['create-workspace', '--name', 'Acme']);
    const link = await cli([
      'invite-admin',
      '--workspace',
      workspaceId,
      '--email',
      'admin@example.test',
    ]);
    const token = link.split('#')[1] as string;

    const preview = await api(s.app, 'POST', '/invitations/preview', { body: { token } });
    expect(preview.body).toMatchObject({ workspaceName: 'Acme', email: 'admin@example.test' });
    const accepted = await api(s.app, 'POST', '/invitations/accept', {
      body: { token, email: 'admin@example.test', password: 'a-long-password' },
    });
    expect(accepted.status).toBe(200);
    expect(sessionOf(accepted).isAdmin).toBe(true);
    const room = sessionOf(accepted).homeRoomId;

    const signIn = async () => {
      const res = await api(s.app, 'POST', '/auth/sign-in', {
        body: { email: 'admin@example.test', password: 'a-long-password' },
      });
      expect(res.status).toBe(200);
      return res.cookies[0]?.value as string;
    };
    const [a, b] = [await signIn(), await signIn()];
    expect(a).not.toBe(b);

    const posts = [
      { commandKey: commandKey(), body: 'from A' },
      { commandKey: commandKey(), body: 'from B' },
    ];
    const first = await api(s.app, 'POST', `/rooms/${room}/messages`, {
      session: a,
      body: posts[0],
    });
    const second = await api(s.app, 'POST', `/rooms/${room}/messages`, {
      session: b,
      body: posts[1],
    });
    expect([first.status, second.status]).toEqual([201, 201]);

    for (const session of [a, b]) {
      const feed = await api(s.app, 'GET', `/rooms/${room}/events`, { session });
      // Each Home message also queues a reply request for the personal agent (S1a): 1, 2 | 3, 4.
      expect(events(feed).items.map((e) => [e.seq, e.kind])).toEqual([
        [1, 'message.created'],
        [2, 'reply_request.queued'],
        [3, 'message.created'],
        [4, 'reply_request.queued'],
      ]);
      const msgs = await api(s.app, 'GET', `/rooms/${room}/messages`, { session });
      expect(messages(msgs).items.map((m) => m.body)).toEqual(['from A', 'from B']);
    }

    const replay = await api(s.app, 'POST', `/rooms/${room}/messages`, {
      session: a,
      body: posts[0],
    });
    expect(replay.status).toBe(201);
    expect(posted(replay).message.id).toBe(posted(first).message.id);
  });
});
