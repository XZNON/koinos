import { hashLinkToken } from '@koinos/core';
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
    env: { DATABASE_URL: t.url, KOINOS_PUBLIC_URL: 'http://localhost:5173' },
  };
  const code = await runCli(argv, io);
  return { code, out, err };
}

describe('operator CLI', () => {
  it('migrate on a migrated database applies nothing', async () => {
    const r = await cli(['migrate']);
    expect(r).toMatchObject({ code: 0, out: ['No pending migrations.'] });
  });

  it('create-workspace prints an ID of a standalone workspace', async () => {
    const r = await cli(['create-workspace', '--name', 'Acme']);
    expect(r.code).toBe(0);
    expect(r.out).toHaveLength(1);
    const ws = await t.db
      .selectFrom('workspace')
      .select(['origin', 'name'])
      .where('id', '=', r.out[0] as string)
      .executeTakeFirstOrThrow();
    expect(ws).toEqual({ origin: 'standalone', name: 'Acme' });
  });

  it('invite-admin prints <KOINOS_PUBLIC_URL>/invite#<token> once and the database holds only its hash', async () => {
    const ws = await cli(['create-workspace', '--name', 'Link Co']);
    const id = ws.out[0] as string;
    const r = await cli(['invite-admin', '--workspace', id, '--email', 'admin@example.test']);
    expect(r.code).toBe(0);
    expect(r.out).toHaveLength(1);
    const link = r.out[0] as string;
    expect(link.startsWith('http://localhost:5173/invite#')).toBe(true);
    const token = link.slice(link.indexOf('#') + 1);
    const row = await t.db
      .selectFrom('invitation')
      .selectAll()
      .where('workspace_id', '=', id)
      .executeTakeFirstOrThrow();
    expect(Buffer.from(row.token_hash).equals(hashLinkToken(token))).toBe(true);
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row).toMatchObject({
      grants_admin: true,
      email: 'admin@example.test',
      state: 'pending',
    });
    const sys = await t.db
      .selectFrom('principal')
      .select('id')
      .where('workspace_id', '=', id)
      .where('kind', '=', 'system')
      .executeTakeFirstOrThrow();
    expect(row.created_by).toBe(sys.id);
  });

  it('an unknown workspace exits non-zero and prints no link', async () => {
    const r = await cli([
      'invite-admin',
      '--workspace',
      crypto.randomUUID(),
      '--email',
      'a@example.test',
    ]);
    expect(r.code).not.toBe(0);
    expect(r.out).toHaveLength(0);
  });

  it('a missing option or an unknown command exits non-zero', async () => {
    expect((await cli(['create-workspace'])).code).not.toBe(0);
    expect((await cli(['nope'])).code).not.toBe(0);
  });

  it('INV-28 spend set changes only today, and refuses a value below reserved + spent', async () => {
    const scope = 'ws:01900000-0000-7000-8000-000000000001';
    const ok = await cli(['spend', 'set', '--scope', scope, '--usd', '0.01']);
    expect(ok.code).toBe(0);
    const row = await t.db
      .selectFrom('spend_day')
      .select('ceiling_microusd')
      .where('scope', '=', scope)
      .executeTakeFirstOrThrow();
    expect(Number(row.ceiling_microusd)).toBe(10_000);
    await t.db
      .updateTable('spend_day')
      .set({ spent_microusd: '9000' })
      .where('scope', '=', scope)
      .execute();
    const low = await cli(['spend', 'set', '--scope', scope, '--usd', '0.005']);
    expect(low.code).toBe(1);
    expect((await cli(['spend', 'set', '--scope', 'nope', '--usd', '1'])).code).toBe(1);
  });
});
