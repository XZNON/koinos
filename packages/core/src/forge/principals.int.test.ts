import { createTestDb, type TestDb } from '@koinos/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isKoinosError } from '../errors.js';
import { resolveInstallation } from './installations.js';
import { resolveForgePrincipal } from './principals.js';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

async function workspace(tag: string): Promise<string> {
  const i = await resolveInstallation(t.db, {
    installationId: tag,
    cloudId: tag,
    siteUrl: `https://${tag}.atlassian.net`,
    environmentId: 'e',
  });
  return i.workspaceId;
}

const named = (name: string) => () => Promise.resolve(name);

describe('resolveForgePrincipal', () => {
  it('concurrent first FITs of one account give one principal and one Home', async () => {
    const workspaceId = await workspace('one');
    const actors = await Promise.all(
      Array.from({ length: 8 }, () =>
        resolveForgePrincipal(t.db, {
          workspaceId,
          accountId: 'acc',
          fetchDisplayName: named('Ana'),
        }),
      ),
    );
    expect(new Set(actors.map((a) => a.principalId)).size).toBe(1);
    const homes = await t.db
      .selectFrom('room')
      .select('id')
      .where('workspace_id', '=', workspaceId)
      .where('kind', '=', 'home')
      .execute();
    expect(homes).toHaveLength(1);
    const p = await t.db
      .selectFrom('principal')
      .select(['display_name', 'kind'])
      .where('id', '=', actors[0]!.principalId)
      .executeTakeFirstOrThrow();
    expect(p).toEqual({ display_name: 'Ana', kind: 'user' });
  });

  it('DN-10 two different first accounts concurrently give exactly one admin; a later person is not admin', async () => {
    const workspaceId = await workspace('admin');
    const both = await Promise.all(
      ['a1', 'a2'].map((accountId) =>
        resolveForgePrincipal(t.db, { workspaceId, accountId, fetchDisplayName: named(accountId) }),
      ),
    );
    expect(both.filter((a) => a.isAdmin)).toHaveLength(1);
    const later = await resolveForgePrincipal(t.db, {
      workspaceId,
      accountId: 'a3',
      fetchDisplayName: named('c'),
    });
    expect(later.isAdmin).toBe(false);
    const admins = await t.db
      .selectFrom('principal')
      .select('id')
      .where('workspace_id', '=', workspaceId)
      .where('is_admin', '=', true)
      .execute();
    expect(admins).toHaveLength(1);
  });

  it('the display name is fetched before the transaction opens (INV-23) and not at all for a known account', async () => {
    const workspaceId = await workspace('inv23');
    let idleInTransaction = -1;
    const fetchDisplayName = async (): Promise<string> => {
      // A backend with an open transaction would show here; none may.
      const r = await t.pool.query(
        "select count(*)::int as n from pg_stat_activity where datname = current_database() and state like 'idle in transaction%'",
      );
      idleInTransaction = (r.rows[0] as { n: number }).n;
      return 'Ivy';
    };
    await resolveForgePrincipal(t.db, { workspaceId, accountId: 'x', fetchDisplayName });
    expect(idleInTransaction).toBe(0);
    let calls = 0;
    await resolveForgePrincipal(t.db, {
      workspaceId,
      accountId: 'x',
      fetchDisplayName: () => {
        calls += 1;
        return Promise.resolve('Ivy');
      },
    });
    expect(calls).toBe(0);
  });

  it('no display name → connector_unavailable (503) and nothing is created', async () => {
    const workspaceId = await workspace('noname');
    await expect(
      resolveForgePrincipal(t.db, {
        workspaceId,
        accountId: 'z',
        fetchDisplayName: () => Promise.resolve(null),
      }),
    ).rejects.toSatisfy((e) => isKoinosError(e, 'connector_unavailable') && e.httpStatus === 503);
    const rows = await t.db
      .selectFrom('principal')
      .select('id')
      .where('workspace_id', '=', workspaceId)
      .where('kind', '=', 'user')
      .execute();
    expect(rows).toHaveLength(0);
  });
});
