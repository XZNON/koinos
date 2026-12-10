import { memberWithHome } from '@koinos/testkit';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runCli, type CliIo } from './run.js';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

async function cli(argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = {
    stdout: (l) => out.push(l),
    stderr: (l) => err.push(l),
    env: { DATABASE_URL: t.url, SECRET_CANARY: 'canary-value-1' },
  };
  const code = await runCli(argv, io);
  return { code, out, err };
}

describe('operator CLI: restore-fixup, workspaces, workspace purge (12 section 4)', () => {
  it('usage lists the three new commands', async () => {
    const r = await cli([]);
    expect(r.code).toBe(2);
    const usage = r.err.join('\n');
    expect(usage).toContain('workspaces');
    expect(usage).toContain('workspace purge --workspace <id> --confirm <name>');
    expect(usage).toContain('restore-fixup');
  });

  it('workspaces prints ID, origin, demo flag, installation, site, created and revoked, and no env value', async () => {
    const m = await memberWithHome(t.db);
    await t.db
      .insertInto('forge_installation')
      .values({
        installation_id: 'inst-cli-1',
        workspace_id: m.workspaceId,
        cloud_id: 'cloud-1',
        site_url: 'https://cli.atlassian.net',
        environment_id: 'env-1',
        revoked_at: new Date('2026-01-02T03:04:05Z'),
      })
      .execute();
    const r = await cli(['workspaces']);
    expect(r.code).toBe(0);
    const line = r.out.find((l) => l.startsWith(m.workspaceId));
    expect(line).toContain('demo=false');
    expect(line).toContain('installation=inst-cli-1');
    expect(line).toContain('site=https://cli.atlassian.net');
    expect(line).toContain('revoked=2026-01-02T03:04:05.000Z');
    expect(r.out.join('\n')).not.toContain('canary-value-1');
  });

  it('workspace purge refuses a live workspace with a non-zero exit and deletes nothing', async () => {
    const m = await memberWithHome(t.db);
    const name = (
      await t.db
        .selectFrom('workspace')
        .select('name')
        .where('id', '=', m.workspaceId)
        .executeTakeFirstOrThrow()
    ).name;
    const r = await cli(['workspace', 'purge', '--workspace', m.workspaceId, '--confirm', name]);
    expect(r.code).toBe(1);
    expect(
      await t.db.selectFrom('workspace').select('id').where('id', '=', m.workspaceId).execute(),
    ).toHaveLength(1);
    expect((await cli(['workspace', 'purge', '--workspace', m.workspaceId])).code).toBe(1);
  });

  it('restore-fixup prints the counts and exits 0', async () => {
    const r = await cli(['restore-fixup']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('restore-fixup actions=0 runs=0 jobs=0');
  });
});
