import { RoomDto, RoomListDto } from '@koinos/contracts';
import { houseWith, type HouseFixture } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, commandKey, events, sessionFor, startApp, type TestApp } from './helpers.js';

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

const listIds = async (who: string, query = ''): Promise<string[]> => {
  const res = await api(s.app, 'GET', `/rooms${query}`, { session: sessions[who]! });
  expect(res.status).toBe(200);
  return RoomListDto.parse(res.body).items.map((r) => r.id);
};

describe('INV-03 through the API', () => {
  it('INV-03 a full-grant member sees a room created later in GET /rooms and GET /rooms/:id', async () => {
    const created = await api(s.app, 'POST', '/rooms', {
      session: sessions.houseAdmin!,
      body: { commandKey: commandKey(), houseId: f.houseId, kind: 'room', name: 'Created later' },
    });
    expect(created.status).toBe(201);
    const id = RoomDto.parse(created.body).id;
    expect(await listIds('full')).toContain(id);
    const got = await api(s.app, 'GET', `/rooms/${id}`, { session: sessions.full! });
    expect(got.status).toBe(200);
    const dto = RoomDto.parse(got.body);
    expect(dto.myAccess).toBe('direct');
    expect(dto.members.find((m) => m.principal.id === f.full.principalId)?.via).toBe('house');
  });

  it('INV-03 an explicit member does not see a room without a row: absent from the list and 404', async () => {
    const id = RoomDto.parse(
      (
        await api(s.app, 'POST', '/rooms', {
          session: sessions.houseAdmin!,
          body: {
            commandKey: commandKey(),
            houseId: f.houseId,
            kind: 'room',
            name: 'Not for explicit',
          },
        })
      ).body,
    ).id;
    expect(await listIds('explicit')).not.toContain(id);
    expect((await api(s.app, 'GET', `/rooms/${id}`, { session: sessions.explicit! })).status).toBe(
      404,
    );
    // The row they do have is listed.
    expect(await listIds('explicit')).toContain(f.room.id);
  });

  it('INV-03 a private room is 404 for everyone without a row, including the workspace admin, the House admin and full-grant members', async () => {
    for (const who of ['admin', 'houseAdmin', 'full', 'outsider']) {
      const res = await api(s.app, 'GET', `/rooms/${f.privateRoom.id}`, {
        session: sessions[who]!,
      });
      expect(res.status, who).toBe(404);
      expect(await listIds(who), who).not.toContain(f.privateRoom.id);
    }
    const lead = await api(s.app, 'GET', `/rooms/${f.privateRoom.id}`, {
      session: sessions.explicit!,
    });
    expect(lead.status).toBe(200);
  });

  it('INV-03 organization membership alone grants nothing: the workspace admin reaches no room', async () => {
    expect(await listIds('admin')).toEqual([]);
    for (const id of [f.room.id, f.workroom.id]) {
      expect((await api(s.app, 'GET', `/rooms/${id}`, { session: sessions.admin! })).status).toBe(
        404,
      );
    }
  });

  it("INV-03 another person's Home is 404", async () => {
    const res = await api(s.app, 'GET', `/rooms/${f.full.homeRoomId}`, {
      session: sessions.houseAdmin!,
    });
    expect(res.status).toBe(404);
  });

  it('INV-03 a member removed with DELETE /rooms/:id/members/:principalId gets 404 on the next GET /rooms/:id/events', async () => {
    const before = await api(s.app, 'GET', `/rooms/${f.room.id}/events`, {
      session: sessions.explicit!,
    });
    expect(before.status).toBe(200);
    const del = await api(
      s.app,
      'DELETE',
      `/rooms/${f.room.id}/members/${f.explicit.principalId}`,
      {
        session: sessions.houseAdmin!,
        body: { commandKey: commandKey() },
      },
    );
    expect(del.status).toBe(204);
    const after = await api(s.app, 'GET', `/rooms/${f.room.id}/events`, {
      session: sessions.explicit!,
    });
    expect(after.status).toBe(404);
  });

  it('INV-03 a grant changed from full to explicit gets 404 on the next poll', async () => {
    const poll = () =>
      api(s.app, 'GET', `/rooms/${f.workroom.id}/events`, { session: sessions.full! });
    expect((await poll()).status).toBe(200);
    const put = await api(s.app, 'PUT', `/houses/${f.houseId}/grants/${f.full.principalId}`, {
      session: sessions.houseAdmin!,
      body: { commandKey: commandKey(), level: 'explicit', isAdmin: false },
    });
    expect(put.status).toBe(200);
    expect((await poll()).status).toBe(404);
    expect(
      events(
        await api(s.app, 'GET', `/rooms/${f.workroom.id}/events`, {
          session: sessions.houseAdmin!,
        }),
      ).items,
    ).toBeDefined();
  });
});
