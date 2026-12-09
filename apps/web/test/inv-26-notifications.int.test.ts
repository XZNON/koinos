import { NotificationDto, NotificationListDto, OpenNotificationResult } from '@koinos/contracts';
import { writeNotification } from '@koinos/core';
import { twoWorkspaces, type TwoWorkspaces } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, commandKey, errorCode, sessionFor, startApp, type TestApp } from './helpers.js';

let s: TestApp;
let w: TwoWorkspaces;
let seq = 0;

beforeAll(async () => {
  s = await startApp();
  w = await twoWorkspaces(s.t.db);
});
afterAll(async () => {
  await s.close();
});

async function notify(
  who: { principalId: string; workspaceId: string },
  over: { priority?: 0 | 1 | 2 | 3; roomId?: string; subjectKind?: string } = {},
): Promise<string> {
  seq += 1;
  await writeNotification(s.t.db, {
    workspaceId: who.workspaceId,
    principalId: who.principalId,
    priority: over.priority ?? 2,
    kind: 'test',
    ...(over.roomId ? { roomId: over.roomId } : {}),
    subjectKind: over.subjectKind ?? 'room',
    subjectId: over.roomId ?? crypto.randomUUID(),
    dedupeKey: `n-${seq}-${crypto.randomUUID()}`,
  });
  const row = await s.t.db
    .selectFrom('notification')
    .select('id')
    .where('principal_id', '=', who.principalId)
    .orderBy('id', 'desc')
    .executeTakeFirstOrThrow();
  return row.id;
}
const open = (session: string, id: string, key = commandKey()) =>
  api(s.app, 'POST', `/notifications/${id}/open`, { session, body: { commandKey: key } });
const stateOf = async (id: string) =>
  (
    await s.t.db
      .selectFrom('notification')
      .select('state')
      .where('id', '=', id)
      .executeTakeFirstOrThrow()
  ).state;

describe('INV-26 notifications', () => {
  it('a recipient who lost room access opens a notification: 404 and it stays unseen', async () => {
    const who = w.a.explicit;
    const session = await sessionFor(s.t, who);
    const id = await notify(who, { roomId: w.a.room.id, priority: 0 });
    await s.t.db
      .deleteFrom('room_member')
      .where('room_id', '=', w.a.room.id)
      .where('principal_id', '=', who.principalId)
      .execute();
    const res = await open(session, id);
    expect(res.status).toBe(404);
    expect(errorCode(res)).toBe('not_found');
    expect(await stateOf(id)).toBe('created');
    // The inbox no longer shows the room name either (ruling 11).
    const list = NotificationListDto.parse(
      (await api(s.app, 'GET', '/notifications', { session })).body,
    );
    expect(list.items.find((i) => i.id === id)?.roomName).toBeNull();
    await s.t.db
      .insertInto('room_member')
      .values({
        workspace_id: who.workspaceId,
        room_id: w.a.room.id,
        principal_id: who.principalId,
        access: 'direct',
        added_by: w.a.houseAdmin.principalId,
      })
      .execute();
  });

  it('NotificationDto carries a subject reference only: exact key set', async () => {
    const session = await sessionFor(s.t, w.a.houseAdmin);
    await notify(w.a.houseAdmin, { roomId: w.a.room.id });
    const res = await api(s.app, 'GET', '/notifications', { session });
    const first = (res.body as { items: Record<string, unknown>[] }).items[0] as object;
    expect(Object.keys(first).sort()).toEqual(
      [
        'createdAt',
        'id',
        'kind',
        'priority',
        'roomId',
        'roomName',
        'seenAt',
        'state',
        'subjectId',
        'subjectKind',
      ].sort(),
    );
    expect(NotificationDto.parse(first).roomName).toBe('General');
  });

  it('opening another principal or workspace notification is 404', async () => {
    const mine = await notify(w.a.houseAdmin, { roomId: w.a.room.id });
    const theirs = await notify(w.b.houseAdmin, { roomId: w.b.room.id });
    const sessionA = await sessionFor(s.t, w.a.full);
    expect((await open(sessionA, mine)).status).toBe(404);
    const sessionA2 = await sessionFor(s.t, w.a.houseAdmin);
    expect((await open(sessionA2, theirs)).status).toBe(404);
    expect((await open(sessionA2, '0190aaaa-0000-7000-8000-000000000001')).status).toBe(404);
  });

  it('a subject kind with no registered check and no room is 404 (deny by default)', async () => {
    const id = await notify(w.a.houseAdmin, { subjectKind: 'task' });
    const res = await open(await sessionFor(s.t, w.a.houseAdmin), id);
    expect(res.status).toBe(404);
    expect(await stateOf(id)).toBe('created');
  });

  it('open marks seen, leaves P0 unresolved, and a replay returns the stored result', async () => {
    const session = await sessionFor(s.t, w.a.houseAdmin);
    const id = await notify(w.a.houseAdmin, { roomId: w.a.room.id, priority: 0 });
    const key = commandKey();
    const first = await open(session, id, key);
    expect(first.status).toBe(200);
    expect(OpenNotificationResult.parse(first.body).subject).toEqual({
      kind: 'room',
      id: w.a.room.id,
      roomId: w.a.room.id,
    });
    expect(await stateOf(id)).toBe('seen');
    const replay = await open(session, id, key);
    expect(replay.body).toEqual(first.body);
    const list = NotificationListDto.parse(
      (await api(s.app, 'GET', '/notifications', { session })).body,
    );
    expect(list.items.find((i) => i.id === id)?.state).toBe('seen');
    expect(list.p0Count).toBeGreaterThan(0);
  });

  it('a P0 notification cannot be set to expired', async () => {
    const id = await notify(w.a.houseAdmin, { priority: 0 });
    await expect(
      s.t.db.updateTable('notification').set({ state: 'expired' }).where('id', '=', id).execute(),
    ).rejects.toThrow();
  });
});

describe('GET /notifications', () => {
  it('lists P0 first, then priority, newest first; filters and counts', async () => {
    const who = w.a.outsider;
    const session = await sessionFor(s.t, who);
    const p2 = await notify(who, { priority: 2 });
    const p0 = await notify(who, { priority: 0 });
    const p1 = await notify(who, { priority: 1 });
    const p0b = await notify(who, { priority: 0 });
    const all = NotificationListDto.parse(
      (await api(s.app, 'GET', '/notifications', { session })).body,
    );
    expect(all.items.map((i) => i.id)).toEqual([p0b, p0, p1, p2]);
    expect(all).toMatchObject({ unreadCount: 4, p0Count: 2 });

    const only1 = NotificationListDto.parse(
      (await api(s.app, 'GET', '/notifications?priority=1', { session })).body,
    );
    expect(only1.items.map((i) => i.id)).toEqual([p1]);

    const after = NotificationListDto.parse(
      (await api(s.app, 'GET', `/notifications?after=${p0}`, { session })).body,
    );
    expect(after.items.map((i) => i.id)).toEqual([p0b, p1]);

    await s.t.db
      .updateTable('notification')
      .set({ state: 'resolved' })
      .where('id', '=', p2)
      .execute();
    const resolved = NotificationListDto.parse(
      (await api(s.app, 'GET', '/notifications?state=resolved', { session })).body,
    );
    expect(resolved.items.map((i) => i.id)).toEqual([p2]);
    const rest = NotificationListDto.parse(
      (await api(s.app, 'GET', '/notifications', { session })).body,
    );
    expect(rest.items).toHaveLength(3);
  });
});
