import type { Connector } from '@koinos/contracts';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { forgeInstallationPair, sendRoom } from '@koinos/testkit';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectorRegistry } from '../connectors/registry.js';
import { proposeSendCommand } from '../sends/actions.js';
import { createArtifactCommand } from '../sends/artifacts.js';
import { KEPT_TABLES, PURGE_ORDER, listWorkspaces, purgeWorkspace } from './purge.js';

let t: TestDb;
const connectors = connectorRegistry([{ id: 'jira' } as unknown as Connector]);
const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;
const DAY = 24 * 60 * 60 * 1000;

beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

async function nameOf(workspaceId: string): Promise<string> {
  return (
    await t.db
      .selectFrom('workspace')
      .select('name')
      .where('id', '=', workspaceId)
      .executeTakeFirstOrThrow()
  ).name;
}

async function revoke(workspaceId: string, daysAgo: number | null): Promise<void> {
  await t.db
    .updateTable('forge_installation')
    .set({ revoked_at: daysAgo === null ? null : new Date(Date.now() - daysAgo * DAY) })
    .where('workspace_id', '=', workspaceId)
    .execute();
}

/** A workspace with rows in many tables: members, a room, an artifact, an action, a job, a receipt and spend. */
async function populated() {
  const r = await sendRoom(t.db, { installation: true });
  const artifact = (
    await createArtifactCommand(t.db, r.lead.actor, r.roomId, {
      commandKey: key(),
      controlGeneration: 0,
      title: 't',
      body: 'hello',
      basedOnDecisionRevisionIds: [],
      citesPublicationIds: [],
    })
  ).body;
  await proposeSendCommand(t.db, r.lead.actor, connectors, artifact.id, {
    commandKey: key(),
    controlGeneration: 0,
    connector: 'jira',
    operation: 'comment.create',
    target: { issueKey: 'CKO-1' },
    audience: { issue: true },
  });
  await t.db
    .insertInto('job')
    .values({ lane: 'web', kind: 'noop', payload: '{}', workspace_id: r.workspaceId })
    .execute();
  await t.db
    .insertInto('spend_day')
    .values({ scope: `ws:${r.workspaceId}`, day: new Date(), ceiling_microusd: '5000000' })
    .execute();
  return r;
}

/** Row counts of every purged table for one workspace. */
async function counts(workspaceId: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  const q = async (table: string, where: ReturnType<typeof sql>): Promise<void> => {
    const res = await sql<{
      n: string;
    }>`SELECT count(*) AS n FROM ${sql.table(table)} WHERE ${where}`.execute(t.db);
    out[table] = Number(res.rows[0]?.n);
  };
  for (const table of PURGE_ORDER) {
    const direct = await sql<{ c: string }>`SELECT column_name AS c FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = ${table} AND column_name = 'workspace_id'`.execute(
      t.db,
    );
    if (direct.rows.length > 0) await q(table, sql`workspace_id = ${workspaceId}`);
  }
  await q('spend_day', sql`scope = ${`ws:${workspaceId}`}`);
  await q('workspace', sql`id = ${workspaceId}`);
  await q('forge_installation', sql`workspace_id = ${workspaceId}`);
  return out;
}

describe('purgeWorkspace (DN-13)', () => {
  it('lists every table of the schema: purged in FK order, or explicitly kept', async () => {
    const tables = await sql<{
      table_name: string;
    }>`SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`.execute(t.db);
    const known = new Set<string>([...PURGE_ORDER, ...KEPT_TABLES]);
    expect(tables.rows.map((r) => r.table_name).filter((n) => !known.has(n))).toEqual([]);
    // Every table with a workspace_id column is in the order, so a later migration cannot be missed.
    const withWs = await sql<{
      table_name: string;
    }>`SELECT table_name FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'workspace_id'`.execute(t.db);
    for (const r of withWs.rows) {
      if (r.table_name !== 'forge_installation') expect(PURGE_ORDER).toContain(r.table_name);
    }
  });

  it('refuses a workspace without an installation (standalone)', async () => {
    const r = await sendRoom(t.db);
    await expect(
      purgeWorkspace(t.db, r.workspaceId, await nameOf(r.workspaceId)),
    ).rejects.toMatchObject({
      code: 'conflict',
    });
    expect((await counts(r.workspaceId)).workspace).toBe(1);
  });

  it('refuses a live installation, one revoked under 30 days ago, and a wrong confirmation name', async () => {
    const r = await populated();
    const name = await nameOf(r.workspaceId);
    await revoke(r.workspaceId, null);
    await expect(purgeWorkspace(t.db, r.workspaceId, name)).rejects.toMatchObject({
      code: 'conflict',
    });
    await revoke(r.workspaceId, 29);
    await expect(purgeWorkspace(t.db, r.workspaceId, name)).rejects.toMatchObject({
      code: 'conflict',
    });
    await revoke(r.workspaceId, 31);
    await expect(purgeWorkspace(t.db, r.workspaceId, `${name} x`)).rejects.toMatchObject({
      code: 'validation_failed',
    });
    await expect(purgeWorkspace(t.db, crypto.randomUUID(), name)).rejects.toMatchObject({
      code: 'not_found',
    });
    expect((await counts(r.workspaceId)).room).toBeGreaterThan(0);
  });

  it('deletes every row of the workspace and leaves the other workspace untouched', async () => {
    const doomed = await populated();
    const keeper = await populated();
    const pair = await forgeInstallationPair(t.db);
    await revoke(doomed.workspaceId, 31);
    const beforeDoomed = await counts(doomed.workspaceId);
    expect(beforeDoomed.principal).toBeGreaterThan(0);
    expect(beforeDoomed.artifact).toBeGreaterThan(0);
    expect(beforeDoomed.action).toBeGreaterThan(0);
    expect(beforeDoomed.job).toBeGreaterThan(0);
    expect(beforeDoomed.spend_day).toBe(1);
    const keeperBefore = await counts(keeper.workspaceId);
    const pairBefore = await counts(pair.a.workspaceId);

    await purgeWorkspace(t.db, doomed.workspaceId, await nameOf(doomed.workspaceId));

    const after = await counts(doomed.workspaceId);
    expect(Object.values(after).every((n) => n === 0)).toBe(true);
    expect(await counts(keeper.workspaceId)).toEqual(keeperBefore);
    expect(await counts(pair.a.workspaceId)).toEqual(pairBefore);
    const receipts = await t.db
      .selectFrom('command_receipt')
      .select('principal_id')
      .where('principal_id', '=', doomed.lead.principalId)
      .execute();
    expect(receipts).toHaveLength(0);
  });

  it('a failure part-way leaves every row in place', async () => {
    const r = await populated();
    await revoke(r.workspaceId, 31);
    const before = await counts(r.workspaceId);
    await sql`CREATE FUNCTION s14a_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced'; END $$`.execute(
      t.db,
    );
    await sql`CREATE TRIGGER s14a_fail BEFORE DELETE ON room FOR EACH ROW EXECUTE FUNCTION s14a_fail()`.execute(
      t.db,
    );
    try {
      await expect(
        purgeWorkspace(t.db, r.workspaceId, await nameOf(r.workspaceId)),
      ).rejects.toThrow();
      expect(await counts(r.workspaceId)).toEqual(before);
    } finally {
      await sql`DROP TRIGGER s14a_fail ON room`.execute(t.db);
      await sql`DROP FUNCTION s14a_fail()`.execute(t.db);
    }
    await purgeWorkspace(t.db, r.workspaceId, await nameOf(r.workspaceId));
    expect((await counts(r.workspaceId)).workspace).toBe(0);
  });
});

describe('listWorkspaces', () => {
  it('returns ID, origin, demo flag, installation, site, created and revoked, and nothing secret', async () => {
    const r = await populated();
    await revoke(r.workspaceId, 3);
    const row = (await listWorkspaces(t.db)).find((w) => w.id === r.workspaceId);
    expect(row).toBeDefined();
    expect(Object.keys(row ?? {}).sort()).toEqual(
      ['createdAt', 'demoMode', 'id', 'installationId', 'origin', 'revokedAt', 'siteUrl'].sort(),
    );
    expect(row?.revokedAt).toBeInstanceOf(Date);
    expect(row?.installationId).toBe(r.installationId);
  });
});
