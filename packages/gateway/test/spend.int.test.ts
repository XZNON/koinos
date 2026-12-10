import { claimedRun, createTestDb, type TestDb } from '@koinos/testkit/web-app';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  clearStaleReservations,
  reserve,
  setTodayCeiling,
  settle,
  utcDay,
  type Ceilings,
} from '../src/spend.js';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

const DAY = '2030-01-15';
const big: Ceilings = { workspaceMicrousd: 1_000_000_000, globalMicrousd: 1_000_000_000 };

async function rows(scope: string, day = DAY) {
  const r = await sql<{ reserved: string; spent: string; ceiling: string }>`
    SELECT reserved_microusd AS reserved, spent_microusd AS spent, ceiling_microusd AS ceiling
    FROM spend_day WHERE scope = ${scope} AND day = ${day}::date`.execute(t.db);
  const row = r.rows[0];
  return row
    ? { reserved: Number(row.reserved), spent: Number(row.spent), ceiling: Number(row.ceiling) }
    : null;
}

async function run() {
  const c = await claimedRun(t.db);
  return { runId: c.runId, workspaceId: c.fixture.workspaceId };
}

const input = (
  r: { runId: string; workspaceId: string },
  estimateMicrousd: number,
  ceilings = big,
  day = DAY,
) => ({ ...r, estimateMicrousd, day, ceilings });

describe('reserve and settle', () => {
  it('INV-28 a reservation beyond the workspace ceiling is refused with scope workspace, no row changed', async () => {
    const r = await run();
    const ws = `ws:${r.workspaceId}`;
    const out = await reserve(t.db, input(r, 100, { workspaceMicrousd: 50, globalMicrousd: 1000 }));
    expect(out).toEqual({ ok: false, scope: 'workspace' });
    expect((await rows(ws))?.reserved ?? 0).toBe(0);
    expect(
      await sql`SELECT reserved_microusd FROM run WHERE id = ${r.runId}`.execute(t.db),
    ).toMatchObject({
      rows: [{ reserved_microusd: '0' }],
    });
  });

  it('INV-28 a reservation beyond the global ceiling is refused with scope global, the workspace row unchanged', async () => {
    const r = await run();
    const day = '2030-02-01';
    const out = await reserve(
      t.db,
      input(r, 100, { workspaceMicrousd: 1000, globalMicrousd: 50 }, day),
    );
    expect(out).toEqual({ ok: false, scope: 'global' });
    expect((await rows(`ws:${r.workspaceId}`, day))?.reserved ?? 0).toBe(0);
    expect((await rows('global', day))?.reserved ?? 0).toBe(0);
  });

  it('INV-28 run spent + reserved + estimate above the budget is refused with scope run, spend rows rolled back', async () => {
    const r = await run();
    const day = '2030-02-02';
    // The run's budget is 500000 micro-USD.
    expect(await reserve(t.db, input(r, 400_000, big, day))).toMatchObject({ ok: true });
    const out = await reserve(t.db, input(r, 200_000, big, day));
    expect(out).toEqual({ ok: false, scope: 'run' });
    expect((await rows(`ws:${r.workspaceId}`, day))?.reserved).toBe(400_000);
  });

  it('INV-28 50 concurrent reservations against a ceiling that fits k: exactly k succeed, none overshoots', async () => {
    const r = await run();
    const day = '2030-02-03';
    const ceilings = { workspaceMicrousd: 70, globalMicrousd: 1_000_000 };
    const out = await Promise.all(
      Array.from({ length: 50 }, () => reserve(t.db, input(r, 10, ceilings, day))),
    );
    expect(out.filter((o) => o.ok)).toHaveLength(7);
    const ws = await rows(`ws:${r.workspaceId}`, day);
    expect(ws?.reserved).toBe(70);
    expect((ws?.reserved ?? 0) + (ws?.spent ?? 0)).toBeLessThanOrEqual(ws?.ceiling ?? 0);
    expect((await rows('global', day))?.reserved).toBe(70);
  });

  it('INV-28 concurrent reservations of one run never pass run.budget_microusd', async () => {
    const r = await run();
    const day = '2030-02-04';
    const out = await Promise.all(
      Array.from({ length: 20 }, () => reserve(t.db, input(r, 100_000, big, day))),
    );
    expect(out.filter((o) => o.ok)).toHaveLength(5);
    const got = await sql<{
      r: string;
    }>`SELECT reserved_microusd AS r FROM run WHERE id = ${r.runId}`.execute(t.db);
    expect(Number(got.rows[0]?.r)).toBe(500_000);
    // Refused attempts left no reservation on the spend rows.
    expect((await rows(`ws:${r.workspaceId}`, day))?.reserved).toBe(500_000);
  });

  it('settle returns reserved, adds the actual to spent and to the run, on the reservation day', async () => {
    const r = await run();
    const day = '2030-02-05';
    const res = await reserve(t.db, input(r, 1000, big, day));
    if (!res.ok) throw new Error('reserve');
    await settle(t.db, res.reservation, 300);
    expect(await rows(`ws:${r.workspaceId}`, day)).toMatchObject({ reserved: 0, spent: 300 });
    expect(await rows('global', day)).toMatchObject({ reserved: 0 });
    const got = await sql<{ s: string; r: string }>`
      SELECT spent_microusd AS s, reserved_microusd AS r FROM run WHERE id = ${r.runId}`.execute(
      t.db,
    );
    expect(got.rows[0]).toEqual({ s: '300', r: '0' });
  });

  it('a settle above the estimate is recorded and the next reservation is refused (ruling 3)', async () => {
    const r = await run();
    const day = '2030-02-06';
    const ceilings = { workspaceMicrousd: 100, globalMicrousd: 1_000_000 };
    const res = await reserve(t.db, input(r, 90, ceilings, day));
    if (!res.ok) throw new Error('reserve');
    await settle(t.db, res.reservation, 150);
    expect(await rows(`ws:${r.workspaceId}`, day)).toMatchObject({ reserved: 0, spent: 150 });
    expect(await reserve(t.db, input(r, 1, ceilings, day))).toEqual({
      ok: false,
      scope: 'workspace',
    });
  });

  it('a reservation at 23:59:59 UTC settles against that day, even after midnight', async () => {
    const r = await run();
    const before = new Date('2030-03-01T23:59:59Z');
    expect(utcDay(before)).toBe('2030-03-01');
    const res = await reserve(t.db, input(r, 500, big, utcDay(before)));
    if (!res.ok) throw new Error('reserve');
    await settle(t.db, res.reservation, 200);
    expect(await rows(`ws:${r.workspaceId}`, '2030-03-01')).toMatchObject({
      reserved: 0,
      spent: 200,
    });
    expect(await rows(`ws:${r.workspaceId}`, '2030-03-02')).toBeNull();
  });
});

describe('setTodayCeiling and boot sweep', () => {
  it('INV-28 a ceiling below reserved + spent is refused; today changes, tomorrow takes the env value', async () => {
    const r = await run();
    const now = new Date('2030-04-10T10:00:00Z');
    const scope = `ws:${r.workspaceId}`;
    const res = await reserve(t.db, input(r, 600, big, utcDay(now)));
    if (!res.ok) throw new Error('reserve');
    await expect(setTodayCeiling(t.db, scope, 500, now)).rejects.toThrow(/below/);
    await setTodayCeiling(t.db, scope, 900, now);
    expect((await rows(scope, '2030-04-10'))?.ceiling).toBe(900);
    const next = await reserve(t.db, input(r, 1, big, '2030-04-11'));
    expect(next).toMatchObject({ ok: true });
    expect((await rows(scope, '2030-04-11'))?.ceiling).toBe(big.workspaceMicrousd);
  });

  it('boot sweep releases reservations of the current day and of runs only', async () => {
    const r = await run();
    const now = new Date('2030-05-05T00:00:01Z');
    await reserve(t.db, input(r, 300, big, '2030-05-05'));
    await reserve(t.db, input(r, 100, big, '2030-05-04'));
    await clearStaleReservations(t.db, now);
    expect((await rows(`ws:${r.workspaceId}`, '2030-05-05'))?.reserved).toBe(0);
    expect((await rows(`ws:${r.workspaceId}`, '2030-05-04'))?.reserved).toBe(100);
    const got = await sql<{
      r: string;
    }>`SELECT reserved_microusd AS r FROM run WHERE id = ${r.runId}`.execute(t.db);
    expect(got.rows[0]?.r).toBe('0');
  });
});
