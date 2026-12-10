import { createStandaloneWorkspace } from '@koinos/core';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { memberWithHome } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runCli, type CliIo } from './run.js';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

async function cli(argv: string[], env: Record<string, string> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = {
    stdout: (l) => out.push(l),
    stderr: (l) => err.push(l),
    env: { DATABASE_URL: t.url, KOINOS_DEMO_MODE_ALLOWED: 'true', ...env },
  };
  return { code: await runCli(argv, io), out, err };
}

async function workspace(admin: { isAdmin?: boolean; email?: string } = {}) {
  const { workspaceId } = await createStandaloneWorkspace(t.db, `seed-${crypto.randomUUID()}`);
  const email = admin.email ?? `asha-${crypto.randomUUID()}@example.test`;
  const m = await memberWithHome(t.db, {
    workspaceId,
    email,
    isAdmin: admin.isAdmin ?? true,
    displayName: 'Asha',
  });
  return { workspaceId, email, principalId: m.principalId };
}

const args = (w: { workspaceId: string; email: string }, extra: string[] = []) => [
  'seed-demo',
  '--workspace',
  w.workspaceId,
  '--issue',
  'CKO-1',
  '--admin-email',
  w.email,
  ...extra,
];

const demoMode = async (workspaceId: string) =>
  (
    await t.db
      .selectFrom('workspace')
      .select('demo_mode')
      .where('id', '=', workspaceId)
      .executeTakeFirstOrThrow()
  ).demo_mode;

describe('DN-14 seed-demo CLI', () => {
  it('seeds, prints the House ID and the admin it seeded as; a re-run exits non-zero with a clear error and no partial state', async () => {
    const w = await workspace();
    const first = await cli(args(w));
    expect(first.code).toBe(0);
    const house = await t.db
      .selectFrom('house')
      .select(['id', 'name'])
      .where('workspace_id', '=', w.workspaceId)
      .executeTakeFirstOrThrow();
    expect(first.out[0]).toBe(house.id);
    expect(first.out[1]).toContain('Asha');
    expect(first.out[1]).toContain(w.principalId);

    const rooms = async () =>
      (
        await t.db
          .selectFrom('room')
          .select('id')
          .where('workspace_id', '=', w.workspaceId)
          .execute()
      ).length;
    const before = await rooms();
    const second = await cli(args(w));
    expect(second.code).not.toBe(0);
    expect(second.err.join(' ')).toContain('already has a House');
    expect(await rooms()).toBe(before);
  });

  it('INV-29 env off: non-zero exit and nothing written', async () => {
    const w = await workspace();
    const r = await cli(args(w), { KOINOS_DEMO_MODE_ALLOWED: 'false' });
    expect(r.code).not.toBe(0);
    expect(await demoMode(w.workspaceId)).toBe(false);
  });

  it('--admin-email is required, and must be an active non-simulated admin of the workspace', async () => {
    const w = await workspace();
    const noEmail = await cli(['seed-demo', '--workspace', w.workspaceId, '--issue', 'CKO-1']);
    expect(noEmail.code).not.toBe(0);
    expect(noEmail.err.join(' ')).toContain('--admin-email is required');

    const stranger = await cli(args({ ...w, email: 'nobody@example.test' }));
    expect(stranger.code).not.toBe(0);

    const plain = await workspace({ isAdmin: false });
    expect((await cli(args(plain))).code).not.toBe(0);

    const other = await workspace();
    const crossWorkspace = await cli(args({ workspaceId: w.workspaceId, email: other.email }));
    expect(crossWorkspace.code).not.toBe(0);

    await t.db
      .updateTable('principal')
      .set({ status: 'suspended' })
      .where('id', '=', w.principalId)
      .execute();
    expect((await cli(args(w))).code).not.toBe(0);
    expect(await demoMode(w.workspaceId)).toBe(false);
  });

  it('validates --workspace and --issue', async () => {
    const w = await workspace();
    const badIssue = await cli([
      'seed-demo',
      '--workspace',
      w.workspaceId,
      '--issue',
      'cko 1',
      '--admin-email',
      w.email,
    ]);
    expect(badIssue.code).not.toBe(0);
    expect(badIssue.err.join(' ')).toContain('--issue');
    const badWs = await cli([
      'seed-demo',
      '--workspace',
      'nope',
      '--issue',
      'CKO-1',
      '--admin-email',
      w.email,
    ]);
    expect(badWs.code).not.toBe(0);
  });

  it('a non-empty workspace is refused', async () => {
    const w = await workspace();
    await t.db.insertInto('house').values({ workspace_id: w.workspaceId, name: 'Mine' }).execute();
    const r = await cli(args(w));
    expect(r.code).not.toBe(0);
    expect(await demoMode(w.workspaceId)).toBe(false);
  });
});
