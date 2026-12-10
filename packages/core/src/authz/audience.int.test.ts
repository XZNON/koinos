import { createTestDb, type TestDb } from '@koinos/db/testing';
import { memberWithHome, roomWithMaster } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allMayRead, audiencePrincipals, houseGrantHolders, roomReaders } from './audience.js';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

describe('audience (I-1 predicate)', () => {
  it('INV-03 a full-grant House member without a room_member row is a reader of a shared room', async () => {
    const f = await roomWithMaster(t.db);
    const granted = await memberWithHome(t.db, { workspaceId: f.workspaceId });
    await t.db
      .insertInto('house_grant')
      .values({
        workspace_id: f.workspaceId,
        house_id: f.houseId,
        principal_id: granted.principalId,
        level: 'full',
      })
      .execute();
    expect((await roomReaders(t.db, [f.roomId])).get(f.roomId)).toContain(granted.principalId);
    expect(await audiencePrincipals(t.db, f.roomId)).toContain(granted.principalId);
    expect(
      await allMayRead(t.db, [f.person.principalId, granted.principalId], { roomId: f.roomId }),
    ).toBe(true);
  });

  it('INV-03 the readers of a house-scope decision include the agents working in the House rooms, not outsiders', async () => {
    const f = await roomWithMaster(t.db);
    const stranger = await memberWithHome(t.db, { workspaceId: f.workspaceId });
    const holders = await houseGrantHolders(t.db, f.houseId);
    const room = await t.db
      .selectFrom('room')
      .select('master_agent_id')
      .where('id', '=', f.roomId)
      .executeTakeFirstOrThrow();
    expect(holders.has(room.master_agent_id as string)).toBe(true);
    expect(holders.has(stranger.principalId)).toBe(false);
  });

  it('INV-05 a House member without a grant is not a reader', async () => {
    const f = await roomWithMaster(t.db);
    const stranger = await memberWithHome(t.db, { workspaceId: f.workspaceId });
    expect(await allMayRead(t.db, [stranger.principalId], { roomId: f.roomId })).toBe(false);
  });
});
