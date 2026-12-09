import { createTestDb, type TestDb } from '@koinos/db/testing';
import { houseWith, memberWithHome, type HouseFixture } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KoinosError } from '../errors.js';
import type { Actor } from './actor.js';
import { check } from './check.js';
import { loadRoomResource } from './load.js';
import { listRoomReaders, roomAccessOf } from './readers.js';

let t: TestDb;
let f: HouseFixture;

beforeAll(async () => {
  t = await createTestDb();
  f = await houseWith(t.db);
});
afterAll(async () => {
  await t.destroy();
});

async function allows(actor: Actor, roomId: string, op: 'room.read'): Promise<boolean> {
  try {
    check(actor, op, await loadRoomResource(t.db, actor, roomId));
    return true;
  } catch (err) {
    if (err instanceof KoinosError) return false;
    throw err;
  }
}

describe('INV-03 against real Postgres', () => {
  it('INV-03 a full-grant member gets direct access to a room and a workroom inserted after the grant', async () => {
    const later = await t.db
      .insertInto('room')
      .values({
        workspace_id: f.workspaceId,
        house_id: f.houseId,
        kind: 'room',
        name: 'Later',
        lead_principal_id: f.houseAdmin.principalId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const laterWork = await t.db
      .insertInto('room')
      .values({
        workspace_id: f.workspaceId,
        house_id: f.houseId,
        kind: 'workroom',
        name: 'Later work',
        lead_principal_id: f.houseAdmin.principalId,
        origin_task_id: f.workroom.originTaskId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    for (const id of [later.id, laterWork.id, f.room.id, f.workroom.id]) {
      const a = await roomAccessOf(t.db, f.workspaceId, f.full.principalId, id);
      expect(a).toMatchObject({ access: 'direct', via: 'house' });
      expect(await allows(f.full.actor, id, 'room.read')).toBe(true);
    }
  });

  it('INV-03 an explicit-grant member without a row has no access', async () => {
    const extra = await t.db
      .insertInto('room')
      .values({
        workspace_id: f.workspaceId,
        house_id: f.houseId,
        kind: 'room',
        name: 'No row',
        lead_principal_id: f.houseAdmin.principalId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    expect((await roomAccessOf(t.db, f.workspaceId, f.explicit.principalId, extra.id)).access).toBe(
      null,
    );
    expect(await allows(f.explicit.actor, extra.id, 'room.read')).toBe(false);
    // With a row, the same member reads.
    expect(
      (await roomAccessOf(t.db, f.workspaceId, f.explicit.principalId, f.room.id)).access,
    ).toBe('direct');
  });

  it('INV-03 organization membership alone grants nothing: the workspace admin reads no room', async () => {
    for (const id of [f.room.id, f.privateRoom.id, f.workroom.id, f.admin.homeRoomId]) {
      const a = await roomAccessOf(t.db, f.workspaceId, f.admin.principalId, id);
      expect(a.access, id).toBe(id === f.admin.homeRoomId ? 'direct' : null);
    }
  });

  it('INV-03 a Home reads only for its owner and agents acting for the owner with a row', async () => {
    const agent = await t.db
      .insertInto('principal')
      .values({
        workspace_id: f.workspaceId,
        kind: 'agent',
        display_name: 'Personal agent',
        acts_for_principal_id: f.full.principalId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const home = f.full.homeRoomId;
    expect((await roomAccessOf(t.db, f.workspaceId, agent.id, home)).access).toBeNull();
    await t.db
      .insertInto('room_member')
      .values({
        workspace_id: f.workspaceId,
        room_id: home,
        principal_id: agent.id,
        access: 'direct',
        added_by: f.full.principalId,
      })
      .execute();
    expect((await roomAccessOf(t.db, f.workspaceId, agent.id, home)).access).toBe('direct');
    // A row for anyone else grants nothing.
    await t.db
      .insertInto('room_member')
      .values({
        workspace_id: f.workspaceId,
        room_id: home,
        principal_id: f.explicit.principalId,
        access: 'direct',
        added_by: f.full.principalId,
      })
      .execute();
    expect(
      (await roomAccessOf(t.db, f.workspaceId, f.explicit.principalId, home)).access,
    ).toBeNull();
    expect((await listRoomReaders(t.db, f.workspaceId, home)).sort()).toEqual(
      [f.full.principalId, agent.id].sort(),
    );
  });

  it('INV-03 listRoomReaders equals the set of principals check(room.read) allows', async () => {
    const people = [f.admin, f.houseAdmin, f.full, f.explicit, f.outsider];
    // Add an ask_only row and a full grant that also has a row, to cover the edge cases.
    await t.db
      .updateTable('room_member')
      .set({ access: 'ask_only' })
      .where('room_id', '=', f.room.id)
      .where('principal_id', '=', f.explicit.principalId)
      .execute();
    await t.db
      .insertInto('room_member')
      .values({
        workspace_id: f.workspaceId,
        room_id: f.room.id,
        principal_id: f.full.principalId,
        access: 'ask_only',
        added_by: f.houseAdmin.principalId,
      })
      .execute();
    const rooms = await t.db
      .selectFrom('room')
      .select('id')
      .where('workspace_id', '=', f.workspaceId)
      .execute();
    expect(rooms.length).toBeGreaterThan(5);
    for (const { id } of rooms) {
      const expected: string[] = [];
      for (const p of people) {
        if (await allows(p.actor, id, 'room.read')) expected.push(p.principalId);
      }
      const readers = await listRoomReaders(t.db, f.workspaceId, id);
      // The agent has a row in `room` and is not an actor of this test.
      const withoutAgent = readers.filter((r) => r !== f.agentId);
      const homes = [f.admin, f.houseAdmin, f.full, f.explicit, f.outsider].map(
        (p) => p.principalId,
      );
      expect(withoutAgent.filter((r) => homes.includes(r)).sort(), id).toEqual(expected.sort());
    }
  });

  it('INV-02 a room of another workspace has no readers and no access', async () => {
    const other = await memberWithHome(t.db);
    expect(await listRoomReaders(t.db, other.workspaceId, f.room.id)).toEqual([]);
    expect((await roomAccessOf(t.db, other.workspaceId, other.principalId, f.room.id)).access).toBe(
      null,
    );
    expect(await allows(other.actor, f.room.id, 'room.read')).toBe(false);
  });

  it('a suspended principal has no access', async () => {
    await t.db
      .updateTable('principal')
      .set({ status: 'suspended' })
      .where('id', '=', f.full.principalId)
      .execute();
    expect(
      (await roomAccessOf(t.db, f.workspaceId, f.full.principalId, f.room.id)).access,
    ).toBeNull();
    expect(await listRoomReaders(t.db, f.workspaceId, f.room.id)).not.toContain(f.full.principalId);
  });
});
