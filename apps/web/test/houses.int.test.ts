import { HouseDto, HouseListDto } from '@koinos/contracts';
import { registerAccessLossHook, type AccessLossEvent } from '@koinos/core';
import { houseWith, type HouseFixture } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  commandKey,
  errorCode,
  events,
  sessionFor,
  startApp,
  type TestApp,
} from './helpers.js';

let s: TestApp;
let f: HouseFixture;
const sessions: Record<string, string> = {};

beforeAll(async () => {
  s = await startApp();
  f = await houseWith(s.t.db);
  for (const k of ['admin', 'houseAdmin', 'full', 'explicit', 'outsider'] as const) {
    sessions[k] = await sessionFor(s.t, f[k]);
  }
});
afterAll(async () => {
  await s.close();
});

const post = (who: string, path: string, body: object) =>
  api(s.app, 'POST', path, {
    session: sessions[who]!,
    body: { commandKey: commandKey(), ...body },
  });

describe('houses', () => {
  it('DN-6 a non-admin POST /houses is 403', async () => {
    for (const who of ['houseAdmin', 'full', 'explicit', 'outsider']) {
      const res = await post(who, '/houses', { name: 'Nope' });
      expect(res.status, who).toBe(403);
      expect(errorCode(res)).toBe('forbidden');
    }
  });

  it('ruling 3: the creator gets a full grant with isAdmin, and the House lists for them', async () => {
    const res = await post('admin', '/houses', { name: 'New House' });
    expect(res.status).toBe(201);
    const house = HouseDto.parse(res.body);
    expect(house.myGrant).toEqual({ level: 'full', isAdmin: true });
    expect(house.grants).toHaveLength(1);
    expect(house.grants[0]?.principal.id).toBe(f.admin.principalId);
  });

  it('INV-24 replaying POST /houses returns the same House and creates one row', async () => {
    const body = { commandKey: commandKey(), name: 'Replayed' };
    const first = await api(s.app, 'POST', '/houses', { session: sessions.admin!, body });
    const second = await api(s.app, 'POST', '/houses', { session: sessions.admin!, body });
    expect(second.status).toBe(first.status);
    expect(second.body).toEqual(first.body);
    const rows = await s.t.db
      .selectFrom('house')
      .select('id')
      .where('workspace_id', '=', f.workspaceId)
      .where('name', '=', 'Replayed')
      .execute();
    expect(rows).toHaveLength(1);
    const other = await api(s.app, 'POST', '/houses', {
      session: sessions.admin!,
      body: { ...body, name: 'Different' },
    });
    expect(errorCode(other)).toBe('idempotency_mismatch');
  });

  it('ruling 3b: a workspace admin lists every House and reads its grants, but no rooms', async () => {
    const list = HouseListDto.parse(
      (await api(s.app, 'GET', '/houses', { session: sessions.admin! })).body,
    );
    expect(list.items.map((h) => h.id)).toContain(f.houseId);
    const detail = await api(s.app, 'GET', `/houses/${f.houseId}`, { session: sessions.admin! });
    expect(detail.status).toBe(200);
    const house = HouseDto.parse(detail.body);
    expect(house.grants.length).toBeGreaterThanOrEqual(3);
    expect(house.rooms).toEqual([]);
    // Others list only Houses they hold a grant in.
    const mine = HouseListDto.parse(
      (await api(s.app, 'GET', '/houses', { session: sessions.outsider! })).body,
    );
    expect(mine.items).toEqual([]);
    expect(
      (await api(s.app, 'GET', `/houses/${f.houseId}`, { session: sessions.outsider! })).status,
    ).toBe(404);
  });

  it('a House member reads the House with the rooms they reach', async () => {
    const house = HouseDto.parse(
      (await api(s.app, 'GET', `/houses/${f.houseId}`, { session: sessions.explicit! })).body,
    );
    expect(house.rooms.map((r) => r.id).sort()).toEqual([f.room.id, f.privateRoom.id].sort());
    expect(house.agents.map((a) => a.principal.id)).toEqual([]);
  });

  it('grants: workspace admin and House admin may set and delete, an explicit member gets 403', async () => {
    const put = (who: string, level: 'full' | 'explicit', isAdmin = false) =>
      api(s.app, 'PUT', `/houses/${f.houseId}/grants/${f.outsider.principalId}`, {
        session: sessions[who]!,
        body: { commandKey: commandKey(), level, isAdmin },
      });
    expect((await put('explicit', 'full')).status).toBe(403);
    expect((await put('full', 'full')).status).toBe(403);
    expect((await put('houseAdmin', 'explicit')).status).toBe(200);
    expect((await put('admin', 'full', true)).status).toBe(200);
    const del = (who: string) =>
      api(s.app, 'DELETE', `/houses/${f.houseId}/grants/${f.outsider.principalId}`, {
        session: sessions[who]!,
        body: { commandKey: commandKey() },
      });
    expect((await del('explicit')).status).toBe(403);
    expect((await del('houseAdmin')).status).toBe(204);
    expect((await del('admin')).status).toBe(404);
  });

  it('ruling 14: revoking a grant deletes every row of the principal in the House, private rooms included, and runs the hooks', async () => {
    const seen: AccessLossEvent[] = [];
    const off = registerAccessLossHook((_tx, e) => {
      seen.push(e);
      return Promise.resolve();
    });
    try {
      // Give the explicit member a publisher role to see it reported.
      await s.t.db
        .updateTable('room_member')
        .set({ roles: ['publisher'] })
        .where('room_id', '=', f.room.id)
        .where('principal_id', '=', f.explicit.principalId)
        .execute();
      const del = await api(
        s.app,
        'DELETE',
        `/houses/${f.houseId}/grants/${f.explicit.principalId}`,
        {
          session: sessions.admin!,
          body: { commandKey: commandKey() },
        },
      );
      expect(del.status).toBe(204);
    } finally {
      off();
    }
    const rows = await s.t.db
      .selectFrom('room_member')
      .select('room_id')
      .where('principal_id', '=', f.explicit.principalId)
      .where('room_id', 'in', [f.room.id, f.privateRoom.id])
      .execute();
    expect(rows).toEqual([]);
    expect(seen).toHaveLength(1);
    // The hooks see every room of the House (a full grant needs no row), rooms with rows included.
    const houseRoomIds = (
      await s.t.db.selectFrom('room').select('id').where('house_id', '=', f.houseId).execute()
    )
      .map((r) => r.id)
      .sort();
    expect(seen[0]?.roomIds.slice().sort()).toEqual(houseRoomIds);
    expect(seen[0]?.lostRoles).toEqual(['publisher']);
    expect(
      (await api(s.app, 'GET', `/rooms/${f.room.id}`, { session: sessions.explicit! })).status,
    ).toBe(404);
    const feed = events(
      await api(s.app, 'GET', `/rooms/${f.room.id}/events`, { session: sessions.houseAdmin! }),
    );
    expect(feed.items.some((e) => e.kind === 'room_member.removed')).toBe(true);
  });
});
