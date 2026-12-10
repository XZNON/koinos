import { createHash } from 'node:crypto';
import { Writable } from 'node:stream';
import { CreatePatReplay, CreatePatResult, PatListDto } from '@koinos/contracts';
import { createPat } from '@koinos/core';
import { assertNoRowContains, memberWithHome, tablesContaining } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, commandKey, errorCode, sessionFor, startApp, type TestApp } from './helpers.js';

let s: TestApp;
let logs = '';
const logStream = new Writable({
  write(chunk: Buffer, _enc, done) {
    logs += chunk.toString();
    done();
  },
});

beforeAll(async () => {
  s = await startApp({ logLevel: 'info', logStream });
});
afterAll(async () => {
  await s.close();
});

async function person() {
  const m = await memberWithHome(s.t.db);
  return { m, session: await sessionFor(s.t, m) };
}

const create = (
  session: string,
  extra: { name?: string; agentName?: string } = {},
  key = commandKey(),
) =>
  api(s.app, 'POST', '/tokens', {
    session,
    body: {
      commandKey: key,
      name: extra.name ?? 'laptop',
      agentName: extra.agentName ?? 'Claude Code',
    },
  });

describe('POST /tokens', () => {
  it('INV-01 PAT: creates the agent for the actor, 30 days, no-store, hash only', async () => {
    const { m, session } = await person();
    const res = await create(session);
    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    const out = CreatePatResult.parse(res.body);
    expect(out.token.startsWith('kp_')).toBe(true);
    expect(out.token.length).toBeGreaterThanOrEqual(46);
    expect(out.mcpUrl).toBe('http://localhost:5173/mcp');
    expect(out.pat.agent.kind).toBe('external_agent');
    expect(out.pat.agent.actsFor?.id).toBe(m.principalId);
    const days = (Date.parse(out.pat.expiresAt) - Date.parse(out.pat.createdAt)) / 86_400_000;
    expect(Math.round(days)).toBe(30);
    const row = await s.t.db
      .selectFrom('personal_access_token')
      .select('token_hash')
      .where('id', '=', out.pat.id)
      .executeTakeFirstOrThrow();
    expect(
      Buffer.from(row.token_hash).equals(createHash('sha256').update(out.token).digest()),
    ).toBe(true);
  });

  it('PAT hash only: the token is in no table, log or list; a replay returns no token', async () => {
    const { session } = await person();
    const key = commandKey();
    const first = CreatePatResult.parse((await create(session, {}, key)).body);
    const replay = await create(session, {}, key);
    expect(replay.status).toBe(201);
    const parsed = CreatePatReplay.parse(replay.body);
    expect(parsed.pat.id).toBe(first.pat.id);
    expect(replay.raw).not.toContain(first.token);
    expect(replay.raw).not.toContain('"token"');
    const listed = await api(s.app, 'GET', '/tokens', { session });
    expect(listed.raw).not.toContain(first.token);
    await assertNoRowContains(s.t.db, first.token);
    const hash = createHash('sha256').update(first.token).digest();
    // The hash lives only in its own column; nowhere else (receipts, events, principals).
    expect(await tablesContaining(s.t.db, hash.toString('hex'))).toEqual(['personal_access_token']);
    await assertNoRowContains(s.t.db, hash.toString('base64url'));
    // PAT never logged: the create, list and replay requests are in the log, the secret is not.
    expect(logs.length).toBeGreaterThan(0);
    expect(logs).not.toContain(first.token);
    expect(logs).not.toContain(hash.toString('hex'));
    expect(logs).not.toContain(hash.toString('base64'));
    expect(logs).not.toContain(hash.toString('base64url'));
  });

  it('same commandKey with other input → idempotency_mismatch', async () => {
    const { session } = await person();
    const key = commandKey();
    await create(session, {}, key);
    const res = await create(session, { name: 'other' }, key);
    expect(res.status).toBe(409);
    expect(errorCode(res)).toBe('idempotency_mismatch');
  });

  it('reuses the agent by name (case-insensitive); 20 concurrent creates make one principal', async () => {
    const { m, session } = await person();
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        create(session, { agentName: i % 2 ? 'claude code' : 'Claude Code', name: `t${i}` }),
      ),
    );
    expect(results.every((r) => r.status === 201)).toBe(true);
    const agents = await s.t.db
      .selectFrom('principal')
      .select('id')
      .where('acts_for_principal_id', '=', m.principalId)
      .where('kind', '=', 'external_agent')
      .execute();
    expect(agents).toHaveLength(1);
    const list = PatListDto.parse((await api(s.app, 'GET', '/tokens', { session })).body);
    expect(list.items).toHaveLength(20);
  });

  it('a persona (real principal differs) gets forbidden and nothing is written', async () => {
    const { m } = await person();
    const other = await memberWithHome(s.t.db, { workspaceId: m.workspaceId });
    const persona = { ...m.actor, realPrincipalId: other.principalId };
    await expect(
      createPat(
        s.t.db,
        persona,
        { commandKey: commandKey(), name: 'x', agentName: 'Persona Agent' },
        { mcpUrl: 'http://x/mcp' },
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });
    const agents = await s.t.db
      .selectFrom('principal')
      .select('id')
      .where('display_name', '=', 'Persona Agent')
      .execute();
    expect(agents).toHaveLength(0);
  });

  it('unauthenticated → 401; a kp_ bearer never authenticates a browser route', async () => {
    const { session } = await person();
    const out = CreatePatResult.parse((await create(session)).body);
    expect((await api(s.app, 'GET', '/tokens')).status).toBe(401);
    const viaBearer = await api(s.app, 'GET', '/tokens', {
      headers: { authorization: `Bearer ${out.token}` },
    });
    expect([401, 404]).toContain(viaBearer.status);
    const home = await api(s.app, 'GET', '/rooms', {
      headers: { authorization: `Bearer ${out.token}` },
    });
    expect([401, 404]).toContain(home.status);
  });

  it('CSRF: a cookie POST and DELETE without the header → 403 csrf_failed', async () => {
    const { session } = await person();
    const res = await api(s.app, 'POST', '/tokens', {
      session,
      noCsrf: true,
      headers: { origin: 'http://localhost:5173' },
      body: { commandKey: commandKey(), name: 'a', agentName: 'b' },
    });
    expect(res.status).toBe(403);
    expect(errorCode(res)).toBe('csrf_failed');
    const del = await api(s.app, 'DELETE', `/tokens/${crypto.randomUUID()}`, {
      session,
      noCsrf: true,
      headers: { origin: 'http://localhost:5173' },
      body: { commandKey: commandKey() },
    });
    expect(del.status).toBe(403);
  });
});

describe('GET /tokens and DELETE /tokens/:id', () => {
  it('lists only the actor’s own tokens, with no secret fields', async () => {
    const a = await person();
    const b = await person();
    const mine = CreatePatResult.parse((await create(a.session)).body);
    await create(b.session);
    const res = await api(s.app, 'GET', '/tokens', { session: a.session });
    const list = PatListDto.parse(res.body);
    expect(list.items.map((p) => p.id)).toEqual([mine.pat.id]);
    expect(res.raw).not.toContain('token_hash');
    expect(res.raw).not.toContain('tokenHash');
  });

  it('revoke sets revokedAt; another person’s id and a random id are the same 404', async () => {
    const a = await person();
    const b = await person();
    const mine = CreatePatResult.parse((await create(a.session)).body);
    const theirs = CreatePatResult.parse((await create(b.session)).body);
    const del = (id: string, session: string) =>
      api(s.app, 'DELETE', `/tokens/${id}`, { session, body: { commandKey: commandKey() } });
    const stolen = await del(theirs.pat.id, a.session);
    const missing = await del(crypto.randomUUID(), a.session);
    expect(stolen.status).toBe(404);
    expect(stolen.raw).toBe(missing.raw);
    expect((await del(mine.pat.id, a.session)).status).toBe(204);
    const list = PatListDto.parse(
      (await api(s.app, 'GET', '/tokens', { session: a.session })).body,
    );
    expect(list.items[0]?.revokedAt).not.toBeNull();
    const still = PatListDto.parse(
      (await api(s.app, 'GET', '/tokens', { session: b.session })).body,
    );
    expect(still.items[0]?.revokedAt).toBeNull();
  });
});

describe('INV-23 token events', () => {
  it('create and revoke each write one event in the owner Home, ids only', async () => {
    const a = await person();
    const key = commandKey();
    const made = CreatePatResult.parse((await create(a.session, {}, key)).body);
    await create(a.session, {}, key); // replay: no second event
    const eventsOf = () =>
      s.t.db
        .selectFrom('event')
        .selectAll()
        .where('room_id', '=', a.m.homeRoomId)
        .where('subject_kind', '=', 'pat')
        .orderBy('seq')
        .execute();
    const created = await eventsOf();
    expect(created.map((e) => e.kind)).toEqual(['pat.created']);
    expect(created[0]).toMatchObject({
      subject_id: made.pat.id,
      actor_principal_id: a.m.principalId,
    });
    expect(Object.keys(created[0]?.payload as object).sort()).toEqual([
      'agentPrincipalId',
      'patId',
    ]);
    const del = (k: string) =>
      api(s.app, 'DELETE', `/tokens/${made.pat.id}`, {
        session: a.session,
        body: { commandKey: k },
      });
    expect((await del(commandKey())).status).toBe(204);
    expect((await del(commandKey())).status).toBe(204); // already revoked: no second event
    const all = await eventsOf();
    expect(all.map((e) => e.kind)).toEqual(['pat.created', 'pat.revoked']);
    const hash = createHash('sha256').update(made.token).digest();
    const text = JSON.stringify(all);
    expect(text).not.toContain(made.token);
    expect(text).not.toContain(hash.toString('hex'));
  });
});
