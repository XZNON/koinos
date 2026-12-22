import { runner } from 'node-pg-migrate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIGRATIONS_DIR, MIGRATIONS_TABLE, migrateUp } from '../src/migrate.js';
import { createTestDb, type TestDb } from '../src/testing/index.js';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb({ migrated: false });
});
afterAll(async () => {
  await t.destroy();
});

const FULL = [
  'get',
  'reply',
  'report',
  'checkpoint',
  'save_draft',
  'propose_decision',
  'delegate',
  'ask',
  'propose_send',
  'direct_task',
];

describe('0012 agent spaces migration (D25)', () => {
  it('adds propose_space to a room master that was never narrowed, once, and leaves the others', async () => {
    await runner({
      databaseUrl: t.url,
      dir: MIGRATIONS_DIR,
      direction: 'up',
      migrationsTable: MIGRATIONS_TABLE,
      count: 11,
      log: () => {},
    });
    const q = async <T>(text: string, values: unknown[] = []): Promise<T[]> =>
      (await t.pool.query(text, values)).rows as T[];
    const [ws] = await q<{ id: string }>(
      `INSERT INTO workspace (name, origin) VALUES ('w', 'standalone') RETURNING id`,
    );
    const [house] = await q<{ id: string }>(
      `INSERT INTO house (workspace_id, name) VALUES ($1, 'h') RETURNING id`,
      [ws!.id],
    );
    const master = async (name: string, grant: string[], status = 'ready'): Promise<string> => {
      const [p] = await q<{ id: string }>(
        `INSERT INTO principal (workspace_id, kind, display_name) VALUES ($1, 'agent', $2) RETURNING id`,
        [ws!.id, name],
      );
      const [r] = await q<{ id: string }>(
        `INSERT INTO room (workspace_id, house_id, kind, name, master_agent_id) VALUES ($1, $2, 'room', $3, $4) RETURNING id`,
        [ws!.id, house!.id, name, p!.id],
      );
      await q(
        `INSERT INTO agent_definition (workspace_id, principal_id, version, kind, template_key, scope, room_id, model_route, tool_grant, system_prompt, status)
         VALUES ($1, $2, 1, 'room_master', 'room-master', 'room', $3, 'turns.default', $4, 'p', $5)`,
        [ws!.id, p!.id, r!.id, grant, status],
      );
      return p!.id;
    };
    const plain = await master('plain', FULL);
    const narrowed = await master('narrowed', ['get', 'reply']);
    const retired = await master('retired', FULL, 'retired');
    await migrateUp(t.url);
    const versions = async (p: string) =>
      q<{ version: number; tool_grant: string[] }>(
        `SELECT version, tool_grant FROM agent_definition WHERE principal_id = $1 ORDER BY version`,
        [p],
      );
    const a = await versions(plain);
    expect(a.map((v) => v.version)).toEqual([1, 2]);
    expect(a[1]!.tool_grant).toEqual([...FULL, 'propose_space']);
    expect(a[0]!.tool_grant).toEqual(FULL);
    expect((await versions(narrowed)).map((v) => v.version)).toEqual([1]);
    expect((await versions(retired)).map((v) => v.version)).toEqual([1]);
    const [setting] = await q<{ agent_spaces: string }>(
      `SELECT agent_spaces FROM workspace WHERE id = $1`,
      [ws!.id],
    );
    expect(setting!.agent_spaces).toBe('ask');
  });
});
