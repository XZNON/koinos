import { HomeDto } from '@koinos/contracts';
import { writeNotification } from '@koinos/core';
import { twoWorkspaces, type TwoWorkspaces } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, sessionFor, startApp, type TestApp } from './helpers.js';

let s: TestApp;
let w: TwoWorkspaces;

beforeAll(async () => {
  s = await startApp();
  w = await twoWorkspaces(s.t.db);
});
afterAll(async () => {
  await s.close();
});

describe('GET /home', () => {
  it('has at most 5 inbox items, P0 and P1 first; myTasks and openHandoffs are []', async () => {
    const who = w.a.outsider;
    for (let i = 0; i < 8; i++) {
      await writeNotification(s.t.db, {
        workspaceId: who.workspaceId,
        principalId: who.principalId,
        priority: [3, 2, 1, 0][i % 4] as 0 | 1 | 2 | 3,
        kind: 'test',
        subjectKind: 'room',
        subjectId: crypto.randomUUID(),
        dedupeKey: `home-${i}`,
      });
    }
    const res = await api(s.app, 'GET', '/home', { session: await sessionFor(s.t, who) });
    expect(res.status).toBe(200);
    const home = HomeDto.parse(res.body);
    expect(home.homeRoomId).toBe(who.homeRoomId);
    expect(home.inbox).toHaveLength(5);
    expect(home.inbox.map((i) => i.priority)).toEqual([0, 0, 1, 1, 2]);
    expect(home.myTasks).toEqual([]);
    expect(home.openHandoffs).toEqual([]);
  });

  it('houses[].rooms holds only rooms the actor can reach: no private room without a row', async () => {
    const full = HomeDto.parse(
      (await api(s.app, 'GET', '/home', { session: await sessionFor(s.t, w.a.full) })).body,
    );
    expect(full.houses).toHaveLength(1);
    const ids = full.houses[0]?.rooms.map((r) => r.id) ?? [];
    expect(ids).toContain(w.a.room.id);
    expect(ids).not.toContain(w.a.privateRoom.id);

    const explicit = HomeDto.parse(
      (await api(s.app, 'GET', '/home', { session: await sessionFor(s.t, w.a.explicit) })).body,
    );
    const explicitIds = explicit.houses[0]?.rooms.map((r) => r.id) ?? [];
    expect(explicitIds).toContain(w.a.privateRoom.id);
    expect(explicitIds).not.toContain(w.a.workroom.id);
  });

  it('the workspace admin sees the House but none of its rooms', async () => {
    const admin = HomeDto.parse(
      (await api(s.app, 'GET', '/home', { session: await sessionFor(s.t, w.a.admin) })).body,
    );
    expect(admin.houses.map((h) => h.house.id)).toEqual([w.a.houseId]);
    expect(admin.houses[0]?.rooms).toEqual([]);
  });

  it('shows nothing of workspace B', async () => {
    const res = await api(s.app, 'GET', '/home', { session: await sessionFor(s.t, w.a.full) });
    expect(res.raw).not.toContain(w.b.houseId);
    expect(res.raw).not.toContain(w.b.room.id);
  });
});
