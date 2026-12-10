import { RoomDto } from '@koinos/contracts';
import { houseWith, type HouseFixture } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, commandKey, events, sessionFor, startApp, type TestApp } from './helpers.js';

let s: TestApp;
let f: HouseFixture;

beforeAll(async () => {
  s = await startApp();
  f = await houseWith(s.t.db);
});
afterAll(async () => {
  await s.close();
});

describe('revoking a grant and leadership', () => {
  it('revoke clears lead and controller, writes room.updated, and a re-granted member does not regain the lead', async () => {
    // `explicit` leads the private room; make them lead and controller of the shared room too.
    await s.t.db
      .updateTable('room')
      .set({
        lead_principal_id: f.explicit.principalId,
        controller_principal_id: f.explicit.principalId,
      })
      .where('id', '=', f.room.id)
      .execute();
    const admin = await sessionFor(s.t, f.houseAdmin);
    const del = await api(
      s.app,
      'DELETE',
      `/houses/${f.houseId}/grants/${f.explicit.principalId}`,
      {
        session: admin,
        body: { commandKey: commandKey() },
      },
    );
    expect(del.status).toBe(204);
    const rooms = await s.t.db
      .selectFrom('room')
      .select(['id', 'lead_principal_id', 'controller_principal_id', 'ownership_generation'])
      .where('id', 'in', [f.room.id, f.privateRoom.id])
      .execute();
    for (const r of rooms) {
      // Ruling 18: the shared room goes to its remaining direct user; the private room has none.
      expect(r.lead_principal_id).toBe(r.id === f.room.id ? f.houseAdmin.principalId : null);
      expect(r.controller_principal_id).toBeNull();
      expect(r.ownership_generation).toBe(1);
    }
    const feed = events(await api(s.app, 'GET', `/rooms/${f.room.id}/events`, { session: admin }));
    expect(feed.items.some((e) => e.kind === 'room.updated')).toBe(true);

    const put = await api(s.app, 'PUT', `/houses/${f.houseId}/grants/${f.explicit.principalId}`, {
      session: admin,
      body: { commandKey: commandKey(), level: 'full', isAdmin: false },
    });
    expect(put.status).toBe(200);
    const member = await sessionFor(s.t, f.explicit);
    const set = await api(s.app, 'PUT', `/rooms/${f.room.id}/members/${f.agentId}`, {
      session: member,
      body: { commandKey: commandKey(), access: 'direct', roles: [] },
    });
    expect(set.status).toBe(403);
    const dto = RoomDto.parse(
      (await api(s.app, 'GET', `/rooms/${f.room.id}`, { session: member })).body,
    );
    expect(dto.lead?.id).toBe(f.houseAdmin.principalId);
    // RoomDto.controller is the effective controller: no explicit one, so the new lead (#25 ruling).
    expect(dto.controller?.id).toBe(f.houseAdmin.principalId);
    // The new lead manages the room.
    const ok = await api(s.app, 'PUT', `/rooms/${f.room.id}/members/${f.agentId}`, {
      session: admin,
      body: { commandKey: commandKey(), access: 'direct', roles: [] },
    });
    expect(ok.status).toBe(200);
  });

  async function ledRoom(kind: 'room' | 'private', rows: string[]): Promise<string> {
    const lead = rows[0]!;
    const room = await s.t.db
      .insertInto('room')
      .values({
        workspace_id: f.workspaceId,
        house_id: f.houseId,
        kind,
        name: `Led ${kind}`,
        lead_principal_id: lead,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    for (const principal_id of rows) {
      await s.t.db
        .insertInto('room_member')
        .values({
          workspace_id: f.workspaceId,
          room_id: room.id,
          principal_id,
          access: 'direct',
          added_by: lead,
        })
        .execute();
    }
    return room.id;
  }

  it('ruling 18: with nobody left, a House admin manages a leadless shared room; a private one gets the next member', async () => {
    const outsider = f.outsider.principalId;
    await s.t.db
      .insertInto('house_grant')
      .values({
        workspace_id: f.workspaceId,
        house_id: f.houseId,
        principal_id: outsider,
        level: 'explicit',
      })
      .execute();
    const empty = await ledRoom('room', [outsider, f.agentId]);
    const priv = await ledRoom('private', [outsider, f.full.principalId]);
    const admin = await sessionFor(s.t, f.houseAdmin);
    const del = await api(s.app, 'DELETE', `/houses/${f.houseId}/grants/${outsider}`, {
      session: admin,
      body: { commandKey: commandKey() },
    });
    expect(del.status).toBe(204);
    const lead = async (id: string) =>
      (
        await s.t.db
          .selectFrom('room')
          .select('lead_principal_id')
          .where('id', '=', id)
          .executeTakeFirstOrThrow()
      ).lead_principal_id;
    expect(await lead(empty)).toBeNull();
    const gens = await s.t.db
      .selectFrom('room')
      .select('ownership_generation')
      .where('id', 'in', [empty, priv])
      .execute();
    expect(gens.map((g) => g.ownership_generation)).toEqual([1, 1]);
    expect(await lead(priv)).toBe(f.full.principalId);
    const put = await api(s.app, 'PUT', `/rooms/${empty}/members/${f.explicit.principalId}`, {
      session: admin,
      body: { commandKey: commandKey(), access: 'direct', roles: [] },
    });
    expect(put.status).toBe(200);
    const patch = await api(s.app, 'PATCH', `/rooms/${empty}`, {
      session: admin,
      body: { commandKey: commandKey(), name: 'Managed' },
    });
    expect(patch.status).toBe(200);
    // A plain member does not gain that power.
    const plain = await api(s.app, 'PATCH', `/rooms/${empty}`, {
      session: await sessionFor(s.t, f.full),
      body: { commandKey: commandKey(), name: 'Nope' },
    });
    expect(plain.status).toBe(403);
  });

  it('an ask_only member may remove themselves; the lead may not (409)', async () => {
    await s.t.db
      .insertInto('room_member')
      .values({
        workspace_id: f.workspaceId,
        room_id: f.workroom.id,
        principal_id: f.outsider.principalId,
        access: 'ask_only',
        added_by: f.houseAdmin.principalId,
      })
      .execute();
    const me = await sessionFor(s.t, f.outsider);
    const del = await api(
      s.app,
      'DELETE',
      `/rooms/${f.workroom.id}/members/${f.outsider.principalId}`,
      {
        session: me,
        body: { commandKey: commandKey() },
      },
    );
    expect(del.status).toBe(204);
    const lead = await api(
      s.app,
      'DELETE',
      `/rooms/${f.workroom.id}/members/${f.houseAdmin.principalId}`,
      {
        session: await sessionFor(s.t, f.houseAdmin),
        body: { commandKey: commandKey() },
      },
    );
    expect(lead.status).toBe(409);
  });
});
