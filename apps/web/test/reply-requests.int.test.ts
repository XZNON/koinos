import {
  ErrorEnvelope,
  PostMessageResponse,
  ProvenanceDto,
  ReplyRequestDto,
} from '@koinos/contracts';
import { claimRun } from '@koinos/core';
import { memberWithHome, roomWithMaster, type RoomWithMaster } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, commandKey, sessionFor, startApp, type TestApp } from './helpers.js';

let s: TestApp;
let f: RoomWithMaster;
let session: string;

beforeAll(async () => {
  s = await startApp();
  f = await roomWithMaster(s.t.db, { extraMembers: 1 });
  session = await sessionFor(s.t, f.person);
});
afterAll(async () => {
  await s.close();
});

const mention = async (text: string, as = session) => {
  const res = await api(s.app, 'POST', `/rooms/${f.roomId}/messages`, {
    session: as,
    body: { commandKey: commandKey(), body: text, addressedIds: [f.masterAgentId] },
  });
  return { res, parsed: PostMessageResponse.parse(res.body) };
};
const act = (id: string, verb: 'cancel' | 'retry', as = session) =>
  api(s.app, 'POST', `/reply-requests/${id}/${verb}`, {
    session: as,
    body: { commandKey: commandKey() },
  });
const code = (r: { body: unknown }): string => ErrorEnvelope.parse(r.body).error.code;

describe('reply requests over HTTP', () => {
  it('POST with addressedIds = [master] → 201 with a queued reply request', async () => {
    const { res, parsed } = await mention('hello master');
    expect(res.status).toBe(201);
    expect(parsed.replyRequests).toHaveLength(1);
    expect(parsed.replyRequests[0]).toMatchObject({
      state: 'queued',
      agent: { id: f.masterAgentId },
    });
  });

  it('cancel your own queued request → 200 cancelled; again → 409; someone else’s → 403', async () => {
    const { parsed } = await mention('to cancel');
    const id = parsed.replyRequests[0]?.id ?? '';
    const other = await sessionFor(s.t, f.extraMembers[0] ?? f.person);
    expect((await act(id, 'cancel', other)).status).toBe(403);
    const ok = await act(id, 'cancel');
    expect(ok.status).toBe(200);
    expect(ReplyRequestDto.parse(ok.body).state).toBe('cancelled');
    const again = await act(id, 'cancel');
    expect([again.status, code(again)]).toEqual([409, 'conflict']);
  });

  it('retry: a queued request → 409; a failed one → 201 new request', async () => {
    const { parsed } = await mention('to retry');
    const rr = parsed.replyRequests[0];
    const id = rr?.id ?? '';
    expect((await act(id, 'retry')).status).toBe(409);
    await s.t.db
      .updateTable('reply_request')
      .set({ state: 'failed' })
      .where('id', '=', id)
      .execute();
    const ok = await act(id, 'retry');
    expect(ok.status).toBe(201);
    const dto = ReplyRequestDto.parse(ok.body);
    expect(dto.id).not.toBe(id);
    expect(dto.messageId).toBe(rr?.messageId);
  });

  it('provenance of an agent message lists sources', async () => {
    const g = await roomWithMaster(s.t.db);
    const gs = await sessionFor(s.t, g.person);
    const out = await api(s.app, 'POST', `/rooms/${g.roomId}/messages`, {
      session: gs,
      body: { commandKey: commandKey(), body: 'q', addressedIds: [g.masterAgentId] },
    });
    const rr = PostMessageResponse.parse(out.body).replyRequests[0];
    const run = await s.t.db
      .selectFrom('run')
      .select('id')
      .where('reply_request_id', '=', rr?.id ?? '')
      .executeTakeFirstOrThrow();
    await claimRun(s.t.db, run.id);
    const reply = await s.t.db
      .insertInto('message')
      .values({
        workspace_id: g.workspaceId,
        room_id: g.roomId,
        seq: '999',
        author_principal_id: g.masterAgentId,
        real_principal_id: g.masterAgentId,
        body: 'a',
        run_id: run.id,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const res = await api(s.app, 'GET', `/messages/${reply.id}/provenance`, { session: gs });
    expect(res.status).toBe(200);
    expect(ProvenanceDto.parse(res.body).sources.length).toBeGreaterThan(0);
  });

  it('INV-02 provenance, cancel and retry with another workspace’s IDs → 404', async () => {
    const { parsed } = await mention('mine');
    const rrId = parsed.replyRequests[0]?.id ?? '';
    const stranger = await memberWithHome(s.t.db);
    const strangerSession = await sessionFor(s.t, stranger);
    expect((await act(rrId, 'cancel', strangerSession)).status).toBe(404);
    expect((await act(rrId, 'retry', strangerSession)).status).toBe(404);
    const prov = await api(s.app, 'GET', `/messages/${parsed.message.id}/provenance`, {
      session: strangerSession,
    });
    expect(prov.status).toBe(404);
  });
});
