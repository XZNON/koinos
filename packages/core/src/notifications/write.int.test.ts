import { createTestDb, type TestDb } from '@koinos/db/testing';
import { memberWithHome } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { writeNotification } from './write.js';

let t: TestDb;

beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

describe('writeNotification', () => {
  it('INV-24 a repeated dedupe_key gives one row', async () => {
    const m = await memberWithHome(t.db);
    const input = {
      workspaceId: m.workspaceId,
      principalId: m.principalId,
      priority: 2 as const,
      kind: 'mention',
      roomId: m.homeRoomId,
      subjectKind: 'room',
      subjectId: m.homeRoomId,
      dedupeKey: 'mention:1',
    };
    expect(await writeNotification(t.db, input)).toEqual({ created: true });
    expect(await writeNotification(t.db, input)).toEqual({ created: false });
    const rows = await t.db
      .selectFrom('notification')
      .select('id')
      .where('principal_id', '=', m.principalId)
      .execute();
    expect(rows).toHaveLength(1);
  });
});
