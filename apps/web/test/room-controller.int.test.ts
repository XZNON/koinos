import { ActionDto, RoomDto } from '@koinos/contracts';
import { memberWithHome, sendRoom } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, sessionFor, startApp, type TestApp } from './helpers.js';

let s: TestApp;
beforeAll(async () => {
  s = await startApp();
});
afterAll(async () => {
  await s.close();
});

const roomOf = async (session: string, roomId: string): Promise<RoomDto> =>
  RoomDto.parse((await api(s.app, 'GET', `/rooms/${roomId}`, { session })).body);

describe('RoomDto.controller is the effective controller (ruling 1)', () => {
  it('a Home room: the owner', async () => {
    const me = await memberWithHome(s.t.db);
    const room = await roomOf(await sessionFor(s.t, me), me.homeRoomId);
    expect(room.controller?.id).toBe(me.principalId);
  });

  it('a room with a lead and no explicit controller: the lead', async () => {
    const r = await sendRoom(s.t.db);
    await s.t.db
      .updateTable('room')
      .set({ controller_principal_id: null })
      .where('id', '=', r.roomId)
      .execute();
    const room = await roomOf(await sessionFor(s.t, r.member), r.roomId);
    expect(room.controller?.id).toBe(r.lead.principalId);
  });

  it('an explicit controller wins over the lead', async () => {
    const r = await sendRoom(s.t.db);
    await s.t.db
      .updateTable('room')
      .set({ controller_principal_id: r.editor.principalId })
      .where('id', '=', r.roomId)
      .execute();
    const room = await roomOf(await sessionFor(s.t, r.member), r.roomId);
    expect(room.controller?.id).toBe(r.editor.principalId);
  });

  it('a leadless room without a controller has none', async () => {
    const r = await sendRoom(s.t.db);
    await s.t.db
      .updateTable('room')
      .set({ controller_principal_id: null, lead_principal_id: null })
      .where('id', '=', r.roomId)
      .execute();
    const room = await roomOf(await sessionFor(s.t, r.member), r.roomId);
    expect(room.controller).toBeNull();
  });
});

describe('ActionDto.viewer.canCheckAgain', () => {
  it('is true only for a real publisher on an unknown action', async () => {
    const r = await sendRoom(s.t.db, { installation: true });
    const art = await s.t.db
      .insertInto('artifact')
      .values({ workspace_id: r.workspaceId, room_id: r.roomId, title: 't' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const rev = await s.t.db
      .insertInto('artifact_revision')
      .values({
        artifact_id: art.id,
        rev_no: 1,
        body: 'b',
        author_principal_id: r.lead.principalId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const action = await s.t.db
      .insertInto('action')
      .values({
        workspace_id: r.workspaceId,
        room_id: r.roomId,
        artifact_id: art.id,
        artifact_revision_id: rev.id,
        connector: 'jira',
        operation: 'comment.create',
        target: JSON.stringify({ cloudId: r.cloudId, issueKey: 'CKO-1' }),
        audience: JSON.stringify({ issue: true }),
        created_by: r.lead.principalId,
        state: 'unknown',
        claimed_by: r.publisher.principalId,
        claimed_at: new Date(),
        uncertain_since: new Date(),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const get = async (m: typeof r.publisher) =>
      ActionDto.parse(
        (await api(s.app, 'GET', `/actions/${action.id}`, { session: await sessionFor(s.t, m) }))
          .body,
      );
    expect((await get(r.publisher)).viewer.canCheckAgain).toBe(true);
    expect((await get(r.lead)).viewer.canCheckAgain).toBe(false);
    expect((await get(r.editor)).viewer.canCheckAgain).toBe(false);
  });
});
