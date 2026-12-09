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
      .select(['id', 'lead_principal_id', 'controller_principal_id'])
      .where('id', 'in', [f.room.id, f.privateRoom.id])
      .execute();
    for (const r of rooms) {
      expect(r.lead_principal_id).toBeNull();
      expect(r.controller_principal_id).toBeNull();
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
    expect(dto.lead).toBeNull();
    expect(dto.controller).toBeNull();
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
