import { createStandaloneWorkspace } from '@koinos/core';
import { twoWorkspaces, type TwoWorkspaces } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runCli } from '../src/cli/run.js';
import { api, commandKey, errorCode, sessionFor, startApp, type TestApp } from './helpers.js';

let s: TestApp;
let w: TwoWorkspaces;
let admin: string;

beforeAll(async () => {
  s = await startApp();
  w = await twoWorkspaces(s.t.db);
  admin = await sessionFor(s.t, w.a.admin);
});
afterAll(async () => {
  await s.close();
});

const reset = (target: string) =>
  api(s.app, 'POST', '/invitations', {
    session: admin,
    body: {
      commandKey: commandKey(),
      kind: 'password_reset',
      roomIds: [],
      targetPrincipalId: target,
    },
  });

describe('ruling 19: a reset must not reach into another workspace', () => {
  it('admin A resetting an account also active in workspace B is 403 and leaves no invitation', async () => {
    const account = await s.t.db
      .selectFrom('principal')
      .select('user_account_id')
      .where('id', '=', w.a.outsider.principalId)
      .executeTakeFirstOrThrow();
    await s.t.db
      .insertInto('principal')
      .values({
        workspace_id: w.b.workspaceId,
        kind: 'user',
        display_name: 'Same person in B',
        user_account_id: account.user_account_id,
      })
      .execute();
    const res = await reset(w.a.outsider.principalId);
    expect(res.status).toBe(403);
    expect(errorCode(res)).toBe('forbidden');
    const rows = await s.t.db
      .selectFrom('invitation')
      .select('id')
      .where('target_principal_id', '=', w.a.outsider.principalId)
      .execute();
    expect(rows).toHaveLength(0);
  });

  it('an account only in A still works', async () => {
    expect((await reset(w.a.houseAdmin.principalId)).status).toBe(201);
  });

  it('the operator CLI still resets the multi-workspace account', async () => {
    const one = await createStandaloneWorkspace(s.t.db, 'CLI one');
    const two = await createStandaloneWorkspace(s.t.db, 'CLI two');
    const account = await s.t.db
      .insertInto('user_account')
      .values({ email: 'multi@example.test', password_hash: 'x' })
      .returning('id')
      .executeTakeFirstOrThrow();
    for (const workspaceId of [one.workspaceId, two.workspaceId]) {
      await s.t.db
        .insertInto('principal')
        .values({
          workspace_id: workspaceId,
          kind: 'user',
          display_name: 'Multi',
          user_account_id: account.id,
        })
        .execute();
    }
    const out: string[] = [];
    const code = await runCli(
      ['reset-link', '--workspace', one.workspaceId, '--email', 'multi@example.test'],
      {
        stdout: (l) => out.push(l),
        stderr: () => undefined,
        env: { DATABASE_URL: s.t.url, KOINOS_PUBLIC_URL: 'http://localhost:5173' },
      },
    );
    expect(code).toBe(0);
    expect(out[0]).toContain('/reset#');
  });
});
