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

describe('S15 migration backfill (04)', () => {
  it('derives template_key and scope, and retires an agent whose place cannot be derived', async () => {
    await runner({
      databaseUrl: t.url,
      dir: MIGRATIONS_DIR,
      direction: 'up',
      migrationsTable: MIGRATIONS_TABLE,
      count: 9,
      log: () => {},
    });
    const q = async <T>(text: string, values: unknown[] = []): Promise<T[]> =>
      (await t.pool.query(text, values)).rows as T[];
    const [ws] = await q<{ id: string }>(
      `INSERT INTO workspace (name, origin) VALUES ('w', 'standalone') RETURNING id`,
    );
    const principal = async (kind: string, name: string): Promise<string> =>
      (
        await q<{ id: string }>(
          `INSERT INTO principal (workspace_id, kind, display_name) VALUES ($1, $2, $3) RETURNING id`,
          [ws!.id, kind, name],
        )
      )[0]!.id;
    const [house] = await q<{ id: string }>(
      `INSERT INTO house (workspace_id, name) VALUES ($1, 'h') RETURNING id`,
      [ws!.id],
    );
    const room = async (name: string, master: string | null): Promise<string> =>
      (
        await q<{ id: string }>(
          `INSERT INTO room (workspace_id, house_id, kind, name, master_agent_id) VALUES ($1, $2, 'room', $3, $4) RETURNING id`,
          [ws!.id, house!.id, name, master],
        )
      )[0]!.id;
    const def = (p: string, kind: string, team: string | null) =>
      q(
        `INSERT INTO agent_definition (workspace_id, principal_id, version, kind, team, model_route, tool_grant, system_prompt)
         VALUES ($1, $2, 1, $3, $4, 'turns.default', ARRAY['get'], 'p')`,
        [ws!.id, p, kind, team],
      );
    const shared = await principal('agent', 'shared master');
    const solo = await principal('agent', 'solo master');
    const qa = await principal('agent', 'qa');
    const dev = await principal('agent', 'dev');
    const lost = await principal('agent', 'lost');
    const roomA = await room('A', solo);
    const roomB = await room('B', shared);
    const roomC = await room('C', shared);
    for (const [p, kind, team] of [
      [shared, 'room_master', null],
      [solo, 'room_master', null],
      [qa, 'specialist', 'qa'],
      [dev, 'specialist', 'frontend'],
      [lost, 'specialist', 'x'],
    ] as const) {
      await def(p, kind, team);
    }
    const lead = await principal('user', 'lead');
    for (const [r, p] of [
      [roomA, qa],
      [roomB, dev],
      [roomB, shared],
      [roomC, lost],
      [roomB, lost],
    ] as const) {
      await q(
        `INSERT INTO room_member (workspace_id, room_id, principal_id, access, added_by) VALUES ($1, $2, $3, 'direct', $4)`,
        [ws!.id, r, p, lead],
      );
    }
    await migrateUp(t.url);
    const rows = await q<{
      name: string;
      template_key: string;
      scope: string;
      room_id: string | null;
      house_id: string | null;
      status: string;
    }>(
      `SELECT p.display_name AS name, d.template_key, d.scope, d.room_id, d.house_id, d.status
         FROM agent_definition d JOIN principal p ON p.id = d.principal_id`,
    );
    const by = Object.fromEntries(rows.map((r) => [r.name, r]));
    expect(by['solo master']).toMatchObject({
      template_key: 'room-master',
      scope: 'room',
      room_id: roomA,
      status: 'ready',
    });
    expect(by['shared master']).toMatchObject({ template_key: 'room-master', status: 'retired' });
    expect(by['qa']).toMatchObject({
      template_key: 'reviewer',
      scope: 'house',
      house_id: house!.id,
      status: 'ready',
    });
    expect(by['dev']).toMatchObject({ template_key: 'worker', scope: 'house', status: 'ready' });
    // `lost` is a member of rooms C and B of the same House: placed in it, not retired.
    expect(by['lost']).toMatchObject({ scope: 'house', status: 'ready' });
    // The retired shared master lost its member row.
    const left = await q(`SELECT 1 FROM room_member WHERE principal_id = $1`, [shared]);
    expect(left).toEqual([]);
  });
});
