import { createTestDb, type TestDb } from '@koinos/db/testing';
import { memberWithHome, type MemberWithHome } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KoinosError } from '../errors.js';
import { runCommand, type CommandInput } from './receipts.js';

let t: TestDb;
let m: MemberWithHome;

beforeAll(async () => {
  t = await createTestDb();
  m = await memberWithHome(t.db);
});
afterAll(async () => {
  await t.destroy();
});

const key = () => crypto.randomUUID();
const base = (
  commandKey: string,
  body: Record<string, unknown> = { v: 1 },
): CommandInput<unknown> => ({
  principalId: m.principalId,
  commandKey,
  routeId: 'POST /x',
  authorize: () => Promise.resolve(),
  body: { ...body, commandKey },
});

async function countRooms(): Promise<number> {
  const r = await t.db.selectFrom('room_member').select('room_id').execute();
  return r.length;
}

describe('runCommand', () => {
  it('INV-24 same key and fingerprint returns the stored status and body with no new effect', async () => {
    const k = key();
    let runs = 0;
    const run = () => {
      runs += 1;
      return Promise.resolve({ status: 201, body: { n: runs } });
    };
    const first = await runCommand(t.db, base(k), run);
    const second = await runCommand(t.db, base(k), run);
    expect(first).toMatchObject({ status: 201, body: { n: 1 }, replayed: false });
    expect(second).toMatchObject({ status: 201, body: { n: 1 }, replayed: true });
    expect(runs).toBe(1);
  });

  it('INV-24 same key with another fingerprint → idempotency_mismatch', async () => {
    const k = key();
    await runCommand(t.db, base(k, { v: 1 }), () => Promise.resolve({ status: 200, body: {} }));
    const err = await runCommand(t.db, base(k, { v: 2 }), () =>
      Promise.resolve({
        status: 200,
        body: {},
      }),
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KoinosError);
    expect((err as KoinosError).code).toBe('idempotency_mismatch');
  });

  it('INV-24 concurrent duplicates produce one effect', async () => {
    const k = key();
    let runs = 0;
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        runCommand(t.db, base(k), async (tx) => {
          runs += 1;
          await tx
            .insertInto('notification')
            .values({
              workspace_id: m.workspaceId,
              principal_id: m.principalId,
              priority: 3,
              kind: 'test',
              subject_kind: 'room',
              subject_id: m.homeRoomId,
              dedupe_key: `effect:${crypto.randomUUID()}`,
            })
            .execute();
          return { status: 201, body: { ok: true } };
        }),
      ),
    );
    expect(runs).toBe(1);
    expect(results.filter((r) => !r.replayed)).toHaveLength(1);
    expect(results.every((r) => r.status === 201)).toBe(true);
    const rows = await t.db
      .selectFrom('notification')
      .select('id')
      .where('kind', '=', 'test')
      .execute();
    expect(rows).toHaveLength(1);
  });

  it('a failed command stores no receipt', async () => {
    const k = key();
    const before = await countRooms();
    await expect(
      runCommand(t.db, base(k), () => {
        return Promise.reject(new Error('boom'));
      }),
    ).rejects.toThrow('boom');
    const rows = await t.db
      .selectFrom('command_receipt')
      .select('command_key')
      .where('command_key', '=', k)
      .execute();
    expect(rows).toHaveLength(0);
    expect(await countRooms()).toBe(before);
  });

  it('stripForReceipt keeps a one-time secret out of the stored receipt and the replay', async () => {
    const k = key();
    const run = () => Promise.resolve({ status: 201, body: { id: 'i1', link: 'secret-link' } });
    const strip = (b: { id: string; link?: string }) => ({ id: b.id });
    const first = await runCommand<{ id: string; link?: string }>(
      t.db,
      { ...base(k), stripForReceipt: strip },
      run,
    );
    expect(first.body.link).toBe('secret-link');
    const replay = await runCommand<{ id: string; link?: string }>(
      t.db,
      { ...base(k), stripForReceipt: strip },
      run,
    );
    expect(replay.body).toEqual({ id: 'i1' });
    const stored = await t.db
      .selectFrom('command_receipt')
      .select('result')
      .where('command_key', '=', k)
      .executeTakeFirstOrThrow();
    expect(JSON.stringify(stored.result)).not.toContain('secret-link');
  });
});
