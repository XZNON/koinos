import { PublicationDto } from '@koinos/contracts';
import { askRooms, type AskRooms } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, commandKey, errorCode, sessionFor, startApp, type TestApp } from './helpers.js';

let s: TestApp;
beforeAll(async () => {
  s = await startApp();
});
afterAll(async () => {
  await s.close();
});

const post = (session: string, path: string, body: unknown) =>
  api(s.app, 'POST', path, { session, body: { commandKey: commandKey(), ...(body as object) } });

async function pending(r: AskRooms) {
  const res = await post(await sessionFor(s.t, r.proposer), `/rooms/${r.backendId}/publications`, {
    audienceRoomId: r.frontendId,
    body: 'The answer.',
    citedDecisionRevisionIds: [],
  });
  return { res, id: res.status === 201 ? PublicationDto.parse(res.body).id : '' };
}

describe('publication routes', () => {
  it('request 201 pending; non-reader 404; release: member 403, outsider 404, wrong body 409, owner 200, second release 409', async () => {
    const r = await askRooms(s.t.db);
    const { res, id } = await pending(r);
    expect(res.status).toBe(201);
    const noRead = await post(
      await sessionFor(s.t, r.outsider),
      `/rooms/${r.backendId}/publications`,
      { audienceRoomId: r.frontendId, body: 'x' },
    );
    expect(noRead.status).toBe(404);
    const path = `/publications/${id}/release`;
    const member = await post(await sessionFor(s.t, r.proposer), path, { body: 'The answer.' });
    expect(member.status).toBe(403);
    const outsider = await post(await sessionFor(s.t, r.outsider), path, { body: 'The answer.' });
    expect(outsider.status).toBe(404);
    const owner = await sessionFor(s.t, r.disclosureOwner);
    const wrong = await post(owner, path, { body: 'Other.' });
    expect([wrong.status, errorCode(wrong)]).toEqual([409, 'conflict']);
    const ok = await post(owner, path, { body: 'The answer.' });
    expect(ok.status).toBe(200);
    expect(PublicationDto.parse(ok.body).state).toBe('released');
    expect((await post(owner, path, { body: 'The answer.' })).status).toBe(409);
  });

  it('list: direction is validated; incoming shows the release; outgoing needs a direct row; CSRF is required', async () => {
    const r = await askRooms(s.t.db);
    const { id } = await pending(r);
    const owner = await sessionFor(s.t, r.disclosureOwner);
    await post(owner, `/publications/${id}/release`, { body: 'The answer.' });
    const lead = await sessionFor(s.t, r.lead);
    const bad = await api(s.app, 'GET', `/rooms/${r.frontendId}/publications?direction=sideways`, {
      session: lead,
    });
    expect(bad.status).toBe(400);
    const incoming = await api(
      s.app,
      'GET',
      `/rooms/${r.frontendId}/publications?direction=incoming`,
      { session: lead },
    );
    expect((incoming.body as { items: unknown[] }).items).toHaveLength(1);
    const out = await api(s.app, 'GET', `/rooms/${r.backendId}/publications?direction=outgoing`, {
      session: lead,
    });
    expect(out.status).toBe(404);
    const noCsrf = await api(s.app, 'POST', `/publications/${id}/withdraw`, {
      session: owner,
      noCsrf: true,
      body: { commandKey: commandKey() },
    });
    expect([noCsrf.status, errorCode(noCsrf)]).toEqual([403, 'csrf_failed']);
    const w = await post(owner, `/publications/${id}/withdraw`, {});
    expect(PublicationDto.parse(w.body).state).toBe('withdrawn');
  });

  it('grant-clearance: an unknown hold is 404', async () => {
    const r = await askRooms(s.t.db);
    const session = await sessionFor(s.t, r.crossOwner);
    const res = await post(session, `/holds/${crypto.randomUUID()}/grant-clearance`, {});
    expect(res.status).toBe(404);
  });
});
