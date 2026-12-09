import { createTestDb, type TestDb } from '@koinos/db/testing';
import { roomWithMaster } from '@koinos/testkit';
import { postMessageCommand } from '../chat/messages.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isKoinosError } from '../errors.js';
import {
  installInstallation,
  resolveInstallation,
  revokeInstallation,
  REINSTALL_WINDOW_MS,
} from './installations.js';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

const claims = (id: string) => ({
  installationId: id,
  cloudId: `cloud-${id}`,
  siteUrl: `https://${id}.atlassian.net`,
  environmentId: 'env-9',
});

describe('resolveInstallation', () => {
  it('10 concurrent first resolutions give one workspace and one installation, with no orphan workspace', async () => {
    const before = await t.db.selectFrom('workspace').select('id').execute();
    const results = await Promise.all(
      Array.from({ length: 10 }, () => resolveInstallation(t.db, claims('race'))),
    );
    expect(new Set(results.map((r) => r.workspaceId)).size).toBe(1);
    const after = await t.db.selectFrom('workspace').select('id').execute();
    expect(after.length - before.length).toBe(1);
    const installs = await t.db
      .selectFrom('forge_installation')
      .select('installation_id')
      .where('installation_id', '=', 'race')
      .execute();
    expect(installs).toHaveLength(1);
  });

  it('fields come from the FIT claims, and the workspace has its system principal', async () => {
    const r = await resolveInstallation(t.db, claims('fields'));
    expect(r).toMatchObject({
      cloudId: 'cloud-fields',
      siteUrl: 'https://fields.atlassian.net',
      environmentId: 'env-9',
    });
    const ws = await t.db
      .selectFrom('workspace')
      .select(['name', 'origin'])
      .where('id', '=', r.workspaceId)
      .executeTakeFirstOrThrow();
    expect(ws).toEqual({ name: 'fields.atlassian.net', origin: 'forge' });
    const sys = await t.db
      .selectFrom('principal')
      .select('kind')
      .where('workspace_id', '=', r.workspaceId)
      .execute();
    expect(sys).toEqual([{ kind: 'system' }]);
  });

  it('missing context claims for an unknown installation → unauthenticated', async () => {
    await expect(resolveInstallation(t.db, { installationId: 'nope' })).rejects.toSatisfy((e) =>
      isKoinosError(e, 'unauthenticated'),
    );
  });
});

describe('lifecycle', () => {
  it('installed twice is idempotent', async () => {
    await installInstallation(t.db, claims('idem'));
    await installInstallation(t.db, claims('idem'));
    expect(
      await t.db
        .selectFrom('forge_installation')
        .select('installation_id')
        .where('installation_id', '=', 'idem')
        .execute(),
    ).toHaveLength(1);
  });

  it('uninstalled sets revoked_at and revokes sessions and PATs; a second call is a no-op', async () => {
    const inst = await resolveInstallation(t.db, claims('bye'));
    const ws = inst.workspaceId;
    const account = await t.db
      .insertInto('user_account')
      .values({ email: 'bye@example.test', password_hash: 'x' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const p = await t.db
      .insertInto('principal')
      .values({ workspace_id: ws, kind: 'user', display_name: 'P', user_account_id: account.id })
      .returning('id')
      .executeTakeFirstOrThrow();
    const agent = await t.db
      .insertInto('principal')
      .values({
        workspace_id: ws,
        kind: 'external_agent',
        display_name: 'A',
        acts_for_principal_id: p.id,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await t.db
      .insertInto('auth_session')
      .values({
        token_hash: Buffer.from('h'),
        user_account_id: account.id,
        workspace_id: ws,
        principal_id: p.id,
        acting_principal_id: p.id,
        expires_at: new Date(Date.now() + 1e9),
      })
      .execute();
    await t.db
      .insertInto('personal_access_token')
      .values({
        workspace_id: ws,
        user_principal_id: p.id,
        agent_principal_id: agent.id,
        name: 'n',
        token_hash: Buffer.from('t'),
        expires_at: new Date(Date.now() + 1e9),
      })
      .execute();

    expect(await revokeInstallation(t.db, 'bye')).toBe(true);
    expect(
      await t.db
        .selectFrom('auth_session')
        .select('token_hash')
        .where('workspace_id', '=', ws)
        .execute(),
    ).toHaveLength(0);
    const pat = await t.db
      .selectFrom('personal_access_token')
      .select('revoked_at')
      .where('workspace_id', '=', ws)
      .executeTakeFirstOrThrow();
    expect(pat.revoked_at).not.toBeNull();
    expect(await revokeInstallation(t.db, 'bye')).toBe(false);
    await expect(resolveInstallation(t.db, claims('bye'))).rejects.toSatisfy((e) =>
      isKoinosError(e, 'installation_revoked'),
    );
  });

  it('reinstall within the window restores the workspace; past it stays revoked', async () => {
    const inst = await resolveInstallation(t.db, claims('again'));
    const t0 = new Date('2026-01-01T00:00:00Z');
    await revokeInstallation(t.db, 'again', t0);
    await installInstallation(
      t.db,
      claims('again'),
      new Date(t0.getTime() + REINSTALL_WINDOW_MS - 1000),
    );
    expect((await resolveInstallation(t.db, claims('again'))).workspaceId).toBe(inst.workspaceId);
    await revokeInstallation(t.db, 'again', t0);
    await expect(
      installInstallation(
        t.db,
        claims('again'),
        new Date(t0.getTime() + REINSTALL_WINDOW_MS + 1000),
      ),
    ).rejects.toSatisfy((e) => isKoinosError(e, 'installation_revoked'));
  });

  describe('revokeInstallation and queued runs', () => {
    it('uninstall fails the workspace’s queued runs and requests, once, and leaves other workspaces alone', async () => {
      const inst = await resolveInstallation(t.db, claims('runs'));
      const mine = await roomWithMaster(t.db, { workspaceId: inst.workspaceId });
      const other = await roomWithMaster(t.db);
      const mention = async (f: typeof mine) =>
        (
          await postMessageCommand(t.db, f.person.actor, f.roomId, {
            commandKey: `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`,
            body: 'hello',
            addressedIds: [f.masterAgentId],
          })
        ).body.replyRequests[0]?.id ?? '';
      const rr = await mention(mine);
      const otherRr = await mention(other);

      expect(await revokeInstallation(t.db, 'runs')).toBe(true);
      const run = await t.db
        .selectFrom('run')
        .selectAll()
        .where('reply_request_id', '=', rr)
        .executeTakeFirstOrThrow();
      expect(run).toMatchObject({ state: 'failed', error: 'installation_revoked' });
      expect(run.token_revoked_at).not.toBeNull();
      const req = await t.db
        .selectFrom('reply_request')
        .select('state')
        .where('id', '=', rr)
        .executeTakeFirstOrThrow();
      expect(req.state).toBe('failed');
      const kinds = await t.db
        .selectFrom('event')
        .select('kind')
        .where('subject_id', 'in', [run.id, rr])
        .execute();
      expect(kinds.map((k) => k.kind)).toEqual(
        expect.arrayContaining(['run.failed', 'reply_request.failed']),
      );
      const events = async () =>
        (await t.db.selectFrom('event').select('id').where('room_id', '=', mine.roomId).execute())
          .length;
      const before = await events();
      expect(await revokeInstallation(t.db, 'runs')).toBe(false);
      expect(await events()).toBe(before);

      const untouched = await t.db
        .selectFrom('run')
        .select('state')
        .where('reply_request_id', '=', otherRr)
        .executeTakeFirstOrThrow();
      expect(untouched.state).toBe('queued');
    });
  });
});
