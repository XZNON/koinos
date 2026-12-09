import { CreateInvitationResponse } from '@koinos/contracts';
import { twoWorkspaces, type TwoWorkspaces } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PASSWORD,
  api,
  commandKey,
  errorCode,
  passwordHash,
  sessionFor,
  startApp,
  type TestApp,
} from './helpers.js';

let s: TestApp;
let w: TwoWorkspaces;
let admin: string;

beforeAll(async () => {
  s = await startApp();
  w = await twoWorkspaces(s.t.db, { passwordHash: await passwordHash() });
  admin = await sessionFor(s.t, w.a.admin);
});
afterAll(async () => {
  await s.close();
});

const NEW_PASSWORD = 'a-brand-new-password';
const reset = (session: string, target: string) =>
  api(s.app, 'POST', '/invitations', {
    session,
    body: {
      commandKey: commandKey(),
      kind: 'password_reset',
      roomIds: [],
      targetPrincipalId: target,
    },
  });

describe('password reset invitations', () => {
  it('only a workspace admin creates a reset link', async () => {
    const plain = await reset(await sessionFor(s.t, w.a.full), w.a.explicit.principalId);
    expect(plain.status).toBe(403);
    const houseAdmin = await reset(await sessionFor(s.t, w.a.houseAdmin), w.a.explicit.principalId);
    expect(houseAdmin.status).toBe(403);
  });

  it('a principal without a user_account is validation_failed', async () => {
    const res = await reset(admin, w.a.agentId);
    expect(res.status).toBe(400);
    expect(errorCode(res)).toBe('validation_failed');
  });

  it('works once: sets the password, ends every earlier session, and a second accept is 404', async () => {
    const target = w.a.full;
    const old1 = await sessionFor(s.t, target);
    const old2 = await sessionFor(s.t, target);
    const res = await reset(admin, target.principalId);
    expect(res.status).toBe(201);
    const made = CreateInvitationResponse.parse(res.body);
    expect(made.link).toMatch(/\/reset#.+/);
    const token = (made.link ?? '').split('#')[1] as string;
    const hours = (Date.parse(made.invitation.expiresAt) - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(0.9);
    expect(hours).toBeLessThanOrEqual(1);

    const preview = await api(s.app, 'POST', '/invitations/preview', { body: { token } });
    expect(preview.body).toMatchObject({ kind: 'password_reset' });

    const acc = await api(s.app, 'POST', '/invitations/accept', {
      body: { token, password: NEW_PASSWORD },
    });
    expect(acc.status).toBe(200);
    const fresh = acc.cookies.find((c) => c.name === 'koinos_session')?.value;
    expect((await api(s.app, 'GET', '/auth/session', { session: fresh })).status).toBe(200);
    for (const old of [old1, old2]) {
      expect((await api(s.app, 'GET', '/auth/session', { session: old })).status).toBe(401);
    }
    const oldPw = await api(s.app, 'POST', '/auth/sign-in', {
      body: { email: target.email, password: PASSWORD },
    });
    expect(oldPw.status).toBe(401);
    const newPw = await api(s.app, 'POST', '/auth/sign-in', {
      body: { email: target.email, password: NEW_PASSWORD },
    });
    expect(newPw.status).toBe(200);

    const again = await api(s.app, 'POST', '/invitations/accept', {
      body: { token, password: 'yet-another-password' },
    });
    expect(again.status).toBe(404);
  });

  it('DN-7 after 1 hour the link is 404', async () => {
    const made = CreateInvitationResponse.parse(
      (await reset(admin, w.a.explicit.principalId)).body,
    );
    await s.t.db
      .updateTable('invitation')
      .set({ expires_at: new Date(Date.now() - 1000) })
      .where('id', '=', made.invitation.id)
      .execute();
    const token = (made.link ?? '').split('#')[1] as string;
    const acc = await api(s.app, 'POST', '/invitations/accept', {
      body: { token, password: NEW_PASSWORD },
    });
    expect(acc.status).toBe(404);
  });

  it('an email that differs from the invitation is 403 and the link still works', async () => {
    const made = CreateInvitationResponse.parse(
      (await reset(admin, w.a.explicit.principalId)).body,
    );
    const token = (made.link ?? '').split('#')[1] as string;
    const wrong = await api(s.app, 'POST', '/invitations/accept', {
      body: { token, email: 'someone-else@example.test', password: NEW_PASSWORD },
    });
    expect(wrong.status).toBe(403);
    const ok = await api(s.app, 'POST', '/invitations/accept', {
      body: { token, email: w.a.explicit.email.toUpperCase(), password: NEW_PASSWORD },
    });
    expect(ok.status).toBe(200);
  });
});
