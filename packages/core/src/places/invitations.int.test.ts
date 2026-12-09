import { createTestDb, type TestDb } from '@koinos/db/testing';
import { memberWithHome } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword } from '../auth/password.js';
import { KoinosError } from '../errors.js';
import { hashLinkToken } from './link-tokens.js';
import {
  acceptMemberInvitation,
  createMemberInvitation,
  previewInvitation,
} from './invitations.js';
import { createStandaloneWorkspace } from './workspaces.js';

let t: TestDb;
let workspaceId: string;
let systemId: string;

beforeAll(async () => {
  t = await createTestDb();
  const ws = await createStandaloneWorkspace(t.db, 'Acme');
  workspaceId = ws.workspaceId;
  systemId = ws.systemPrincipalId;
});
afterAll(async () => {
  await t.destroy();
});

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    return err instanceof KoinosError ? err.code : 'other';
  }
  return 'none';
}

const invite = (over: Record<string, unknown> = {}) =>
  createMemberInvitation(t.db, { workspaceId, createdBy: systemId, ...over });

describe('member invitations', () => {
  it('create-workspace makes a standalone workspace with one system principal "Koinos"', async () => {
    const ws = await t.db
      .selectFrom('workspace')
      .select(['origin', 'name'])
      .where('id', '=', workspaceId)
      .executeTakeFirstOrThrow();
    expect(ws).toEqual({ origin: 'standalone', name: 'Acme' });
    const sys = await t.db
      .selectFrom('principal')
      .select(['kind', 'display_name'])
      .where('workspace_id', '=', workspaceId)
      .execute();
    expect(sys).toEqual([{ kind: 'system', display_name: 'Koinos' }]);
  });

  it('stores only the token hash, expiring in 7 days', async () => {
    const inv = await invite({ email: 'Admin@Example.test', grantsAdmin: true });
    const row = await t.db
      .selectFrom('invitation')
      .selectAll()
      .where('id', '=', inv.id)
      .executeTakeFirstOrThrow();
    expect(Buffer.from(row.token_hash).equals(hashLinkToken(inv.token))).toBe(true);
    expect(JSON.stringify(row)).not.toContain(inv.token);
    const days = (row.expires_at.getTime() - row.created_at.getTime()) / 86_400_000;
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThan(7.01);
  });

  it('only an admin or the system principal can invite', async () => {
    const member = await memberWithHome(t.db, { workspaceId });
    expect(
      await codeOf(createMemberInvitation(t.db, { workspaceId, createdBy: member.principalId })),
    ).toBe('forbidden');
  });

  it('accept creates account, principal, Home and the owner room_member row; the invitation becomes accepted', async () => {
    const inv = await invite({ email: 'new@example.test', grantsAdmin: true });
    const preview = await previewInvitation(t.db, inv.token);
    expect(preview).toMatchObject({
      kind: 'member',
      workspaceName: 'Acme',
      email: 'new@example.test',
    });

    const out = await acceptMemberInvitation(t.db, {
      token: inv.token,
      email: 'NEW@example.test',
      password: 'correct horse battery',
      displayName: 'Nia',
    });
    expect(out.actor).toMatchObject({ workspaceId, kind: 'user', isAdmin: true });
    const principal = await t.db
      .selectFrom('principal')
      .select(['display_name', 'is_admin', 'user_account_id'])
      .where('id', '=', out.actor.principalId)
      .executeTakeFirstOrThrow();
    expect(principal).toMatchObject({
      display_name: 'Nia',
      is_admin: true,
      user_account_id: out.userAccountId,
    });
    const member = await t.db
      .selectFrom('room_member')
      .select('access')
      .where('room_id', '=', out.homeRoomId)
      .where('principal_id', '=', out.actor.principalId)
      .executeTakeFirstOrThrow();
    expect(member.access).toBe('direct');
    const room = await t.db
      .selectFrom('room')
      .select(['kind', 'owner_principal_id'])
      .where('id', '=', out.homeRoomId)
      .executeTakeFirstOrThrow();
    expect(room).toEqual({ kind: 'home', owner_principal_id: out.actor.principalId });
    const row = await t.db
      .selectFrom('invitation')
      .select(['state', 'accepted_by'])
      .where('id', '=', inv.id)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ state: 'accepted', accepted_by: out.actor.principalId });

    // reuse
    expect(
      await codeOf(acceptMemberInvitation(t.db, { token: inv.token, password: 'whatever12' })),
    ).toBe('not_found');
    expect(await codeOf(previewInvitation(t.db, inv.token))).toBe('not_found');
  });

  it('a non-admin invitation does not make the principal an admin', async () => {
    const inv = await invite({ email: 'plain@example.test' });
    const out = await acceptMemberInvitation(t.db, { token: inv.token, password: 'password-123' });
    expect(out.actor.isAdmin).toBe(false);
  });

  it('unknown and expired tokens → not_found', async () => {
    expect(
      await codeOf(
        acceptMemberInvitation(t.db, {
          token: 'nope',
          password: 'password-123',
          email: 'a@b.test',
        }),
      ),
    ).toBe('not_found');
    const inv = await invite({ email: 'late@example.test' });
    await t.db
      .updateTable('invitation')
      .set({ expires_at: new Date(Date.now() - 1000) })
      .where('id', '=', inv.id)
      .execute();
    expect(
      await codeOf(acceptMemberInvitation(t.db, { token: inv.token, password: 'password-123' })),
    ).toBe('not_found');
  });

  it('an email that differs from the invitation → forbidden and the invitation stays pending', async () => {
    const inv = await invite({ email: 'owner@example.test' });
    expect(
      await codeOf(
        acceptMemberInvitation(t.db, {
          token: inv.token,
          email: 'other@example.test',
          password: 'password-123',
        }),
      ),
    ).toBe('forbidden');
    const row = await t.db
      .selectFrom('invitation')
      .select('state')
      .where('id', '=', inv.id)
      .executeTakeFirstOrThrow();
    expect(row.state).toBe('pending');
  });

  it('existing account with a wrong password → unauthenticated; already a member → conflict', async () => {
    const hash = await hashPassword('right-password');
    const other = await createStandaloneWorkspace(t.db, 'Other');
    const existing = await memberWithHome(t.db, {
      workspaceId: other.workspaceId,
      email: 'multi@example.test',
      passwordHash: hash,
    });
    const inv = await invite({ email: 'multi@example.test' });
    expect(
      await codeOf(acceptMemberInvitation(t.db, { token: inv.token, password: 'wrong-password' })),
    ).toBe('unauthenticated');
    const ok = await acceptMemberInvitation(t.db, { token: inv.token, password: 'right-password' });
    expect(ok.userAccountId).toBe(existing.userAccountId);

    const again = await invite({ email: 'multi@example.test' });
    expect(
      await codeOf(
        acceptMemberInvitation(t.db, { token: again.token, password: 'right-password' }),
      ),
    ).toBe('conflict');
  });
});
