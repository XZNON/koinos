import { PresenceDto, PrincipalListDto, RoomDto, RoomListDto } from '@koinos/contracts';
import { houseWith, type HouseFixture } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PresenceStore } from '../src/presence/store.js';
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
let clock = 1_000_000;
const sessions: Record<string, string> = {};

beforeAll(async () => {
  s = await startApp({ presence: new PresenceStore(() => clock) });
  f = await houseWith(s.t.db);
  for (const k of ['admin', 'houseAdmin', 'full', 'explicit', 'outsider'] as const) {
    sessions[k] = await sessionFor(s.t, f[k]);
  }
});
afterAll(async () => {
  await s.close();
});

const create = (who: string, body: object) =>
  api(s.app, 'POST', '/rooms', {
    session: sessions[who]!,
    body: { commandKey: commandKey(), houseId: f.houseId, name: 'R', ...body },
  });

describe('rooms', () => {
  it('DN-6 kinds: room and workroom need a House admin or full grant, private any grant (ruling 4)', async () => {
    expect((await create('explicit', { kind: 'room' })).status).toBe(403);
    expect((await create('explicit', { kind: 'private' })).status).toBe(201);
    expect((await create('full', { kind: 'room' })).status).toBe(201);
    expect((await create('admin', { kind: 'room' })).status).toBe(403);
    expect((await create('admin', { kind: 'private' })).status).toBe(403);
    expect((await create('outsider', { kind: 'room' })).status).toBe(404);
    expect(
      (await create('houseAdmin', { kind: 'workroom', originTaskId: f.workroom.originTaskId }))
        .status,
    ).toBe(201);
  });

  it('a workroom without originTaskId is 400, and other kinds reject one', async () => {
    const res = await create('houseAdmin', { kind: 'workroom' });
    expect(res.status).toBe(400);
    expect(errorCode(res)).toBe('validation_failed');
    expect(
      (await create('houseAdmin', { kind: 'room', originTaskId: f.workroom.originTaskId })).status,
    ).toBe(400);
  });

  it('ruling 5: the creator leads with a direct row, memberIds need a grant, agentIds get direct rows, and the master is always a new room-master agent (D24)', async () => {
    const res = await create('full', {
      kind: 'room',
      memberIds: [f.explicit.principalId],
      agentIds: [f.agentId],
    });
    expect(res.status).toBe(201);
    const dto = RoomDto.parse(res.body);
    expect(dto.lead?.id).toBe(f.full.principalId);
    expect(dto.master?.displayName).toBe(`${dto.name} master`);
    expect(dto.master?.id).not.toBe(f.agentId);
    const rows = await s.t.db
      .selectFrom('room_member')
      .select(['principal_id', 'access'])
      .where('room_id', '=', dto.id)
      .execute();
    expect(rows.map((r) => r.principal_id).sort()).toEqual(
      [f.full.principalId, f.explicit.principalId, f.agentId, dto.master?.id ?? ''].sort(),
    );
    expect(rows.every((r) => r.access === 'direct')).toBe(true);
    const bad = await create('full', { kind: 'room', memberIds: [f.outsider.principalId] });
    expect(bad.status).toBe(400);
    expect(errorCode(bad)).toBe('validation_failed');
  });

  it('ruling 7: a workroom task the actor cannot read is 404', async () => {
    const res = await create('houseAdmin', {
      kind: 'workroom',
      originTaskId: '0190aaaa-0000-7000-8000-000000000009',
    });
    expect(res.status).toBe(404);
  });

  it('INV-23 room.created is the room seq 1 event, committed with the room', async () => {
    const dto = RoomDto.parse((await create('houseAdmin', { kind: 'room', name: 'Evented' })).body);
    expect(dto.lastSeq).toBe(2);
    const feed = events(
      await api(s.app, 'GET', `/rooms/${dto.id}/events`, { session: sessions.houseAdmin! }),
    );
    expect(feed.items).toHaveLength(2);
    expect(feed.items[0]).toMatchObject({ seq: 1, kind: 'room.created', subjectId: dto.id });
    expect(feed.items[1]).toMatchObject({
      seq: 2,
      kind: 'agent.created',
      subjectId: dto.master?.id,
    });
    expect(feed.items[0]?.actor.id).toBe(f.houseAdmin.principalId);
  });

  it('INV-24 replaying POST /rooms creates one room', async () => {
    const body = { commandKey: commandKey(), houseId: f.houseId, kind: 'room', name: 'Once only' };
    const a = await api(s.app, 'POST', '/rooms', { session: sessions.houseAdmin!, body });
    const b = await api(s.app, 'POST', '/rooms', { session: sessions.houseAdmin!, body });
    expect(b.body).toEqual(a.body);
    const n = await s.t.db
      .selectFrom('room')
      .select('id')
      .where('workspace_id', '=', f.workspaceId)
      .where('name', '=', 'Once only')
      .execute();
    expect(n).toHaveLength(1);
  });

  it('an ask_only entry in GET /rooms carries only id, name, master and access (exact key set)', async () => {
    await s.t.db
      .insertInto('room_member')
      .values({
        workspace_id: f.workspaceId,
        room_id: f.workroom.id,
        principal_id: f.explicit.principalId,
        access: 'ask_only',
        added_by: f.houseAdmin.principalId,
      })
      .execute();
    const res = await api(s.app, 'GET', '/rooms', { session: sessions.explicit! });
    const list = RoomListDto.parse(res.body);
    const entry = (res.body as { items: Record<string, unknown>[] }).items.find(
      (i) => i.id === f.workroom.id,
    );
    expect(Object.keys(entry ?? {}).sort()).toEqual(['access', 'id', 'master', 'name']);
    expect(list.items.some((i) => i.id === f.workroom.id && i.access === 'ask_only')).toBe(true);
    // Reading it stays 404 (INV-04).
    expect(
      (await api(s.app, 'GET', `/rooms/${f.workroom.id}`, { session: sessions.explicit! })).status,
    ).toBe(404);
  });

  it('GET /rooms filters by houseId and kind', async () => {
    const res = await api(s.app, 'GET', `/rooms?houseId=${f.houseId}&kind=private`, {
      session: sessions.explicit!,
    });
    const items = RoomListDto.parse(res.body).items;
    expect(items.map((i) => i.id)).toContain(f.privateRoom.id);
    expect(items.every((i) => i.access === 'direct' && i.kind === 'private')).toBe(true);
  });

  it('PATCH by a non-lead is 403, by the lead updates and writes room.updated', async () => {
    const patch = (who: string, body: object) =>
      api(s.app, 'PATCH', `/rooms/${f.room.id}`, {
        session: sessions[who]!,
        body: { commandKey: commandKey(), ...body },
      });
    expect((await patch('full', { name: 'Hijack' })).status).toBe(403);
    const ok = await patch('houseAdmin', { name: 'Renamed', judgmentsEnabled: true });
    expect(ok.status).toBe(200);
    expect(RoomDto.parse(ok.body)).toMatchObject({ name: 'Renamed', judgmentsEnabled: true });
    const feed = events(
      await api(s.app, 'GET', `/rooms/${f.room.id}/events`, { session: sessions.houseAdmin! }),
    );
    expect(feed.items.some((e) => e.kind === 'room.updated')).toBe(true);
    // A non-reader gets 404, and an empty patch is 400.
    expect((await patch('outsider', { name: 'x' })).status).toBe(404);
    expect((await patch('houseAdmin', {})).status).toBe(400);
  });
});

describe('presence', () => {
  it('a heartbeat lists the actor, a non-member gets 404, and the window is 30 s', async () => {
    const path = `/rooms/${f.room.id}/presence`;
    expect((await api(s.app, 'POST', path, { session: sessions.houseAdmin! })).status).toBe(204);
    const present = PresenceDto.parse(
      (await api(s.app, 'GET', path, { session: sessions.full! })).body,
    );
    expect(present.present.map((p) => p.id)).toEqual([f.houseAdmin.principalId]);
    expect((await api(s.app, 'POST', path, { session: sessions.outsider! })).status).toBe(404);
    expect((await api(s.app, 'GET', path, { session: sessions.outsider! })).status).toBe(404);
    clock += 31_000;
    expect(
      PresenceDto.parse((await api(s.app, 'GET', path, { session: sessions.full! })).body).present,
    ).toEqual([]);
  });

  it('a fresh server instance returns present: []', async () => {
    const path = `/rooms/${f.room.id}/presence`;
    await api(s.app, 'POST', path, { session: sessions.houseAdmin! });
    const fresh = await startApp({}, s.t);
    try {
      const res = await api(fresh.app, 'GET', path, { session: sessions.houseAdmin! });
      expect(PresenceDto.parse(res.body).present).toEqual([]);
    } finally {
      await fresh.close();
    }
  });
});

describe('principals', () => {
  const list = async (who: string, query = '') =>
    PrincipalListDto.parse(
      (await api(s.app, 'GET', `/principals${query}`, { session: sessions[who]! })).body,
    ).items.map((p) => p.id);

  it('ruling 6: a workspace admin sees everyone but system principals', async () => {
    await s.t.db
      .insertInto('principal')
      .values({ workspace_id: f.workspaceId, kind: 'system', display_name: 'Koinos' })
      .execute();
    const ids = await list('admin');
    expect(ids).toEqual(
      expect.arrayContaining([f.full.principalId, f.outsider.principalId, f.agentId]),
    );
    const res = await api(s.app, 'GET', '/principals', { session: sessions.admin! });
    expect(res.raw).not.toContain('"system"');
  });

  it('others see themselves and principals sharing a House or a room; the outsider sees only themselves', async () => {
    expect(await list('outsider')).toEqual([f.outsider.principalId]);
    expect(await list('full')).toEqual(
      expect.arrayContaining([f.houseAdmin.principalId, f.full.principalId]),
    );
    expect(await list('full')).not.toContain(f.outsider.principalId);
  });

  it('roomId lists the readers after room.read, q filters by name', async () => {
    const ids = await list('houseAdmin', `?roomId=${f.room.id}`);
    expect(ids).toEqual(
      expect.arrayContaining([f.full.principalId, f.houseAdmin.principalId, f.agentId]),
    );
    expect(ids).not.toContain(f.outsider.principalId);
    expect(
      (await api(s.app, 'GET', `/principals?roomId=${f.room.id}`, { session: sessions.outsider! }))
        .status,
    ).toBe(404);
    expect(await list('admin', '?q=outs')).toEqual([f.outsider.principalId]);
  });
});
