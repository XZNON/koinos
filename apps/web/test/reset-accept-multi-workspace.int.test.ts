import { CreateInvitationResponse } from '@koinos/contracts';
import { createHome, createPasswordResetByEmail, createStandaloneWorkspace } from '@koinos/core';
import { twoWorkspaces, type TwoWorkspaces } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PASSWORD,
  api,
  commandKey,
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

async function joinWorkspaceB(userAccountId: string): Promise<void> {
  await s.t.db
    .insertInto('principal')
    .values({
      workspace_id: w.b.workspaceId,
      kind: 'user',
      display_name: 'Joined B',
      user_account_id: userAccountId,
    })
    .execute();
}

describe('ruling 19 at accept', () => {
  it('an admin-made reset is not_found once the account joined another workspace, and nothing changes', async () => {
    const target = w.a.full;
    const old = await sessionFor(s.t, target);
    const made = CreateInvitationResponse.parse(
      (
        await api(s.app, 'POST', '/invitations', {
          session: admin,
          body: {
            commandKey: commandKey(),
            kind: 'password_reset',
            roomIds: [],
            targetPrincipalId: target.principalId,
          },
        })
      ).body,
    );
    await joinWorkspaceB(target.userAccountId);
    const token = (made.link ?? '').split('#')[1] as string;
    const acc = await api(s.app, 'POST', '/invitations/accept', {
      body: { token, password: 'a-brand-new-password' },
    });
    expect(acc.status).toBe(404);
    expect((await api(s.app, 'GET', '/auth/session', { session: old })).status).toBe(200);
    const signIn = await api(s.app, 'POST', '/auth/sign-in', {
      body: { email: target.email, password: PASSWORD, workspaceId: w.a.workspaceId },
    });
    expect(signIn.status).toBe(200);
    const row = await s.t.db
      .selectFrom('invitation')
      .select('state')
      .where('id', '=', made.invitation.id)
      .executeTakeFirstOrThrow();
    expect(row.state).toBe('pending');
  });

  it('a CLI-made (system principal) reset in the same situation still works', async () => {
    const ws = await createStandaloneWorkspace(s.t.db, 'CLI Co');
    const target = w.a.explicit;
    await s.t.db
      .insertInto('principal')
      .values({
        workspace_id: ws.workspaceId,
        kind: 'user',
        display_name: 'Also here',
        user_account_id: target.userAccountId,
      })
      .returning('id')
      .executeTakeFirstOrThrow()
      .then((p) =>
        s.t.db
          .transaction()
          .execute((tx) => createHome(tx, { workspaceId: ws.workspaceId, ownerPrincipalId: p.id })),
      );
    const { token } = await createPasswordResetByEmail(s.t.db, {
      workspaceId: ws.workspaceId,
      createdBy: ws.systemPrincipalId,
      email: target.email,
    });
    const acc = await api(s.app, 'POST', '/invitations/accept', {
      body: { token, password: 'a-brand-new-password' },
    });
    expect(acc.status).toBe(200);
  });
});
