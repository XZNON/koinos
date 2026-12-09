import { createMemberInvitation, createStandaloneWorkspace } from '@koinos/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, startApp, type TestApp, errorCode, sessionOf } from './helpers.js';

let s: TestApp;
let workspaceId: string;
let systemId: string;

beforeAll(async () => {
  s = await startApp();
  const ws = await createStandaloneWorkspace(s.t.db, 'Acme');
  workspaceId = ws.workspaceId;
  systemId = ws.systemPrincipalId;
});
afterAll(async () => {
  await s.close();
});

const invite = (email?: string) =>
  createMemberInvitation(s.t.db, {
    workspaceId,
    createdBy: systemId,
    grantsAdmin: true,
    ...(email ? { email } : {}),
  });

describe('invitations', () => {
  it('preview of a bad token gives 404', async () => {
    const res = await api(s.app, 'POST', '/invitations/preview', { body: { token: 'nope' } });
    expect(res.status).toBe(404);
    expect(errorCode(res)).toBe('not_found');
  });

  it('preview returns the workspace and the bound email', async () => {
    const { token } = await invite('bound@example.test');
    const res = await api(s.app, 'POST', '/invitations/preview', { body: { token } });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      kind: 'member',
      workspaceName: 'Acme',
      email: 'bound@example.test',
    });
  });

  it('accept sets the session cookie and returns the session; a second accept gives 404', async () => {
    const { token } = await invite();
    const body = {
      token,
      email: 'new@example.test',
      password: 'a-long-password',
      displayName: 'Nia',
    };
    const res = await api(s.app, 'POST', '/invitations/accept', { body });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ isAdmin: true, actor: { displayName: 'Nia' } });
    const cookie = res.cookies.find((c) => c.name === 'koinos_session');
    expect(cookie?.value).toBeTruthy();
    const me = await api(s.app, 'GET', '/auth/session', { session: cookie?.value });
    expect(sessionOf(me).homeRoomId).toBe(sessionOf(res).homeRoomId);

    const again = await api(s.app, 'POST', '/invitations/accept', { body });
    expect(again.status).toBe(404);
  });

  it('an email that differs from the invitation gives 403 forbidden and keeps it pending', async () => {
    const { token } = await invite('right@example.test');
    const wrong = await api(s.app, 'POST', '/invitations/accept', {
      body: { token, email: 'wrong@example.test', password: 'a-long-password' },
    });
    expect(wrong.status).toBe(403);
    expect(errorCode(wrong)).toBe('forbidden');
    const ok = await api(s.app, 'POST', '/invitations/accept', {
      body: { token, email: 'RIGHT@example.test', password: 'a-long-password' },
    });
    expect(ok.status).toBe(200);
  });

  it('invitation link secrets are not stored in command receipts', async () => {
    const { token } = await invite();
    await api(s.app, 'POST', '/invitations/accept', {
      body: { token, email: 'receipt@example.test', password: 'a-long-password' },
    });
    const receipts = await s.t.db.selectFrom('command_receipt').select('result').execute();
    expect(JSON.stringify(receipts)).not.toContain(token);
  });

  it('/invitations/* is limited to 10 per minute per IP', async () => {
    const limited = await startApp(
      { rateLimits: { authPerMinute: 2, principalPerMinute: 300 } },
      s.t,
    );
    const codes: number[] = [];
    for (let i = 0; i < 3; i++) {
      codes.push(
        (await api(limited.app, 'POST', '/invitations/preview', { body: { token: 'x' } })).status,
      );
    }
    expect(codes).toEqual([404, 404, 429]);
    await limited.close();
  });
});
