import { createStandaloneWorkspace, hashLinkToken } from '@koinos/core';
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

describe('reset-link', () => {
  it('prints one /reset# link and the database holds only its hash', async () => {
    const ws = await createStandaloneWorkspace(t.db, 'Reset Co');
    const m = await memberWithHome(t.db, {
      workspaceId: ws.workspaceId,
      email: 'Person@Example.test',
    });
    const r = await cli([
      'reset-link',
      '--workspace',
      m.workspaceId,
      '--email',
      'person@example.test',
    ]);
    expect(r.code).toBe(0);
    expect(r.out).toHaveLength(1);
    const link = r.out[0] as string;
    expect(link.startsWith('http://localhost:5173/reset#')).toBe(true);
    const token = link.slice(link.indexOf('#') + 1);
    const row = await t.db
      .selectFrom('invitation')
      .selectAll()
      .where('workspace_id', '=', m.workspaceId)
      .executeTakeFirstOrThrow();
    expect(Buffer.from(row.token_hash).equals(hashLinkToken(token))).toBe(true);
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row).toMatchObject({ kind: 'password_reset', target_principal_id: m.principalId });
    expect(r.err).toEqual([]);
  });

  it('an unknown email or workspace exits non-zero without a link or secret', async () => {
    const ws = await createStandaloneWorkspace(t.db, 'Other Co');
    const m = await memberWithHome(t.db, { workspaceId: ws.workspaceId });
    const noEmail = await cli([
      'reset-link',
      '--workspace',
      m.workspaceId,
      '--email',
      'nobody@example.test',
    ]);
    const noWorkspace = await cli([
      'reset-link',
      '--workspace',
      crypto.randomUUID(),
      '--email',
      m.email,
    ]);
    for (const r of [noEmail, noWorkspace]) {
      expect(r.code).not.toBe(0);
      expect(r.out).toEqual([]);
      expect(r.err.join('\n')).not.toContain('postgres');
    }
  });
});
