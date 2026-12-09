import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appliedCount, bundledCount, migrateUp } from './migrate.js';
import { createTestDb, type TestDb } from './testing/index.js';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb({ migrated: false });
});
afterAll(async () => {
  await t.destroy();
});

describe('migrate', () => {
  it('reports 0 applied before the first migration', async () => {
    expect(await appliedCount(t.pool)).toBe(0);
    expect(bundledCount()).toBeGreaterThanOrEqual(1);
  });

  it('a second migrate applies nothing, and the applied count equals the bundled count', async () => {
    const first = await migrateUp(t.url);
    expect(first).toContain('0001_schema');
    expect(await migrateUp(t.url)).toEqual([]);
    expect(await appliedCount(t.pool)).toBe(bundledCount());
  });

  it('concurrent migrations under the advisory lock apply each file once', async () => {
    const fresh = await createTestDb({ migrated: false });
    try {
      await Promise.all([migrateUp(fresh.url), migrateUp(fresh.url), migrateUp(fresh.url)]);
      expect(await appliedCount(fresh.pool)).toBe(bundledCount());
    } finally {
      await fresh.destroy();
    }
  });
});
