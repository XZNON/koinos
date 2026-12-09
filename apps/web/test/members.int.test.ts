import { RoomMemberDto } from '@koinos/contracts';
import { registerAccessLossHook } from '@koinos/core';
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

const put = (who: string, roomId: string, principalId: string, body: object) =>
  api(s.app, 'PUT', `/rooms/${roomId}/members/${principalId}`, {
    session: sessions[who]!,
    body: { commandKey: commandKey(), ...body },
  });
const del = (who: string, roomId: string, principalId: string) =>
  api(s.app, 'DELETE', `/rooms/${roomId}/members/${principalId}`, {
    session: sessions[who]!,
    body: { commandKey: commandKey() },
  });

describe('members', () => {
  it('the lead sets access and roles, and room_member.set shows in the feed with actor and real principal', async () => {
    const res = await put('houseAdmin', f.room.id, f.full.principalId, {
      access: 'direct',
      roles: ['editor', 'publisher'],
    });
    expect(res.status).toBe(200);
    expect(RoomMemberDto.parse(res.body).roles.sort()).toEqual(['editor', 'publisher']);
    const feed = events(
      await api(s.app, 'GET', `/rooms/${f.room.id}/events`, { session: sessions.houseAdmin! }),
    );
    const ev = feed.items.find((e) => e.kind === 'room_member.set');
    expect(ev?.actor.id).toBe(f.houseAdmin.principalId);
    expect(ev?.realPrincipalId).toBe(f.houseAdmin.principalId);
    expect(ev?.subjectId).toBe(f.full.principalId);
  });

  it('a reader who is not lead gets 403, a non-reader 404', async () => {
    expect(
      (await put('full', f.room.id, f.explicit.principalId, { access: 'direct', roles: [] }))
        .status,
    ).toBe(403);
    expect(
      (await put('outsider', f.room.id, f.explicit.principalId, { access: 'direct', roles: [] }))
        .status,
    ).toBe(404);
    expect(
      (await put('admin', f.room.id, f.explicit.principalId, { access: 'direct', roles: [] }))
        .status,
    ).toBe(404);
  });

  it('ruling 2: ask_only on a full-grant member is validation_failed', async () => {
    const res = await put('houseAdmin', f.room.id, f.full.principalId, {
      access: 'ask_only',
      roles: [],
    });
    expect(res.status).toBe(400);
    expect(errorCode(res)).toBe('validation_failed');
  });

  it('a person without a House grant cannot become a member; an explicit member can be limited to ask_only', async () => {
    expect(
      (await put('houseAdmin', f.room.id, f.outsider.principalId, { access: 'direct', roles: [] }))
        .status,
    ).toBe(400);
    expect(
      (
        await put('houseAdmin', f.room.id, f.explicit.principalId, {
          access: 'ask_only',
          roles: [],
        })
      ).status,
    ).toBe(200);
    expect(
      (await api(s.app, 'GET', `/rooms/${f.room.id}`, { session: sessions.explicit! })).status,
    ).toBe(404);
  });

  it("a Home's members cannot be changed: the owner gets 403, others 404", async () => {
    const home = f.full.homeRoomId;
    expect(
      (await put('full', home, f.explicit.principalId, { access: 'direct', roles: [] })).status,
    ).toBe(403);
    expect(
      (await put('houseAdmin', home, f.explicit.principalId, { access: 'direct', roles: [] }))
        .status,
    ).toBe(404);
    expect((await del('full', home, f.full.principalId)).status).toBe(403);
  });

  it('ruling 17: the lead or a House admin removes anyone, a member removes themselves, nobody removes the lead', async () => {
    // `full` has a row now (set above). A plain reader may not remove another.
    expect((await del('full', f.room.id, f.agentId)).status).toBe(403);
    expect((await del('full', f.room.id, f.full.principalId)).status).toBe(204);
    expect((await del('full', f.room.id, f.full.principalId)).status).toBe(404);
    const leadRemoved = await del('houseAdmin', f.room.id, f.houseAdmin.principalId);
    expect(leadRemoved.status).toBe(409);
    expect(errorCode(leadRemoved)).toBe('conflict');
    expect((await del('houseAdmin', f.room.id, f.agentId)).status).toBe(204);
  });

  it('INV-23 an access-loss hook that throws rolls back the membership change and its event', async () => {
    await put('houseAdmin', f.workroom.id, f.full.principalId, {
      access: 'direct',
      roles: ['publisher'],
    });
    const before = events(
      await api(s.app, 'GET', `/rooms/${f.workroom.id}/events`, { session: sessions.houseAdmin! }),
    );
    const off = registerAccessLossHook(() => Promise.reject(new Error('hook failed')));
    try {
      const res = await put('houseAdmin', f.workroom.id, f.full.principalId, {
        access: 'direct',
        roles: [],
      });
      expect(res.status).toBe(500);
      expect((await del('houseAdmin', f.workroom.id, f.full.principalId)).status).toBe(500);
    } finally {
      off();
    }
    const row = await s.t.db
      .selectFrom('room_member')
      .select('roles')
      .where('room_id', '=', f.workroom.id)
      .where('principal_id', '=', f.full.principalId)
      .executeTakeFirst();
    expect(row?.roles).toEqual(['publisher']);
    const after = events(
      await api(s.app, 'GET', `/rooms/${f.workroom.id}/events`, { session: sessions.houseAdmin! }),
    );
    expect(after.lastSeq).toBe(before.lastSeq);
  });

  it('INV-24 replaying PUT returns the stored result with one event', async () => {
    const body = { commandKey: commandKey(), access: 'direct', roles: ['editor'] };
    const call = () =>
      api(s.app, 'PUT', `/rooms/${f.privateRoom.id}/members/${f.explicit.principalId}`, {
        session: sessions.explicit!,
        body,
      });
    const a = await call();
    const b = await call();
    expect(a.status).toBe(200);
    expect(b.body).toEqual(a.body);
    const feed = events(
      await api(s.app, 'GET', `/rooms/${f.privateRoom.id}/events`, { session: sessions.explicit! }),
    );
    expect(feed.items.filter((e) => e.kind === 'room_member.set')).toHaveLength(1);
  });
});
