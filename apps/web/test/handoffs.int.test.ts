import { createJiraConnector } from '@koinos/connectors';
import { ActionDto, ArtifactDto, HandoffDto, RoomDto } from '@koinos/contracts';
import { connectorRegistry, expireHandoff } from '@koinos/core';
import { memberWithHome, sendRoom, twoWorkspaces, type SendRoom } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, commandKey, errorCode, sessionFor, startApp, type TestApp } from './helpers.js';

let s: TestApp;
let r: SendRoom;
const sess: Record<string, string> = {};

beforeAll(async () => {
  s = await startApp({ connectors: connectorRegistry([createJiraConnector()]) });
  r = await sendRoom(s.t.db, { installation: true });
  for (const [k, m] of Object.entries({
    lead: r.lead,
    publisher: r.publisher,
    editor: r.editor,
    member: r.member,
    askOnly: r.askOnly,
    stranger: r.stranger,
  })) {
    sess[k] = await sessionFor(s.t, m);
  }
});
afterAll(async () => {
  await s.close();
});

const gen = async (): Promise<number> =>
  (
    await s.t.db
      .selectFrom('room')
      .select('control_generation')
      .where('id', '=', r.roomId)
      .executeTakeFirstOrThrow()
  ).control_generation;

const handoff = (res: { body: unknown }) => HandoffDto.parse(res.body);
const roomOf = async (who = 'lead') =>
  RoomDto.parse((await api(s.app, 'GET', `/rooms/${r.roomId}`, { session: sess[who]! })).body);

async function offer(over: Record<string, unknown> = {}, who = 'lead') {
  return api(s.app, 'POST', '/handoffs', {
    session: sess[who]!,
    body: {
      commandKey: commandKey(),
      kind: 'lease',
      roomId: r.roomId,
      toPrincipalId: r.editor.principalId,
      expectedGeneration: await gen(),
      ...over,
    },
  });
}

const act = (id: string, verb: string, who: string, body: Record<string, unknown> = {}) =>
  api(s.app, 'POST', `/handoffs/${id}/${verb}`, {
    session: sess[who]!,
    body: { commandKey: commandKey(), ...body },
  });

const accept = async (id: string, who = 'editor', expectedGeneration?: number) =>
  act(id, 'accept', who, { expectedGeneration: expectedGeneration ?? (await gen()) });

/** Ends whatever handoff is open on the room, so each test starts clean. */
async function reset(): Promise<void> {
  await s.t.db
    .updateTable('handoff')
    .set({ state: 'cancelled', decided_at: new Date() })
    .where('room_id', '=', r.roomId)
    .where('state', 'in', ['offered', 'active'])
    .execute();
  await s.t.db
    .updateTable('room')
    .set({ controller_principal_id: r.lead.principalId })
    .where('id', '=', r.roomId)
    .execute();
}

describe('lease state table (05)', () => {
  it('offer, accept, return: the controller and generation follow the lease', async () => {
    await reset();
    const g0 = await gen();
    const o = await offer();
    expect(o.status).toBe(201);
    const h = handoff(o);
    expect(h).toMatchObject({ kind: 'lease', state: 'offered', target: { kind: 'room' } });
    expect(h.leaseExpiresAt).toBeDefined();
    // The offer wrote its event, the recipient's P1 and the expiry job in one transaction.
    const ev = await s.t.db
      .selectFrom('event')
      .select('kind')
      .where('subject_id', '=', h.id)
      .execute();
    expect(ev.map((e) => e.kind)).toEqual(['handoff.offered']);
    const p1 = await s.t.db
      .selectFrom('notification')
      .select('state')
      .where('principal_id', '=', r.editor.principalId)
      .where('dedupe_key', '=', `handoff.offered:${h.id}`)
      .executeTakeFirstOrThrow();
    expect(p1.state).toBe('created');
    const job = await s.t.db
      .selectFrom('job')
      .select('dedupe_key')
      .where('dedupe_key', '=', `handoff:${h.id}:offer`)
      .executeTakeFirst();
    expect(job).toBeDefined();

    const acc = await accept(h.id);
    expect(acc.status).toBe(200);
    expect(handoff(acc).state).toBe('active');
    expect((await roomOf()).controller?.id).toBe(r.editor.principalId);
    expect(await gen()).toBe(g0 + 1);
    expect(
      (
        await s.t.db
          .selectFrom('notification')
          .select('state')
          .where('dedupe_key', '=', `handoff.offered:${h.id}`)
          .executeTakeFirstOrThrow()
      ).state,
    ).toBe('resolved');
    expect((await roomOf('member')).openHandoff?.id).toBe(h.id);

    const back = await act(h.id, 'return', 'editor');
    expect(handoff(back).state).toBe('returned');
    expect((await roomOf()).controller?.id).toBe(r.lead.principalId);
    expect(await gen()).toBe(g0 + 2);
    expect((await roomOf()).openHandoff).toBeUndefined();
  });

  it('revoke by the grantor behaves like return', async () => {
    await reset();
    const g0 = await gen();
    const h = handoff(await offer());
    await accept(h.id);
    expect(handoff(await act(h.id, 'revoke', 'lead')).state).toBe('revoked');
    expect((await roomOf()).controller?.id).toBe(r.lead.principalId);
    expect(await gen()).toBe(g0 + 2);
  });

  it('decline (recipient) and cancel (grantor) end an offer without a generation change', async () => {
    await reset();
    const g0 = await gen();
    const a = handoff(await offer());
    expect(handoff(await act(a.id, 'decline', 'editor')).state).toBe('declined');
    const b = handoff(await offer());
    expect(handoff(await act(b.id, 'cancel', 'lead')).state).toBe('cancelled');
    expect(await gen()).toBe(g0);
  });

  it('wrong party 403, terminal state 409, a second open handoff 409, self offer 400', async () => {
    await reset();
    const h = handoff(await offer());
    expect((await offer()).status).toBe(409);
    expect((await act(h.id, 'accept', 'lead', { expectedGeneration: await gen() })).status).toBe(
      403,
    );
    expect((await act(h.id, 'cancel', 'editor')).status).toBe(403);
    expect((await act(h.id, 'return', 'editor')).status).toBe(409);
    expect((await act(h.id, 'revoke', 'lead')).status).toBe(409);
    await act(h.id, 'cancel', 'lead');
    expect((await accept(h.id)).status).toBe(409);
    expect((await offer({ toPrincipalId: r.lead.principalId })).status).toBe(400);
  });

  it('only the owner may offer (403); a non-reader gets 404; the recipient must be a person with direct access (400)', async () => {
    await reset();
    expect((await offer({}, 'member')).status).toBe(403);
    expect((await offer({}, 'stranger')).status).toBe(404);
    expect((await offer({ toPrincipalId: r.askOnly.principalId })).status).toBe(400);
    expect((await offer({ toPrincipalId: r.stranger.principalId })).status).toBe(400);
    expect((await offer({ leaseMinutes: 241 })).status).toBe(400);
    expect((await offer({ kind: 'transfer', leaseMinutes: 5 })).status).toBe(400);
    const home = await memberWithHome(s.t.db, { workspaceId: r.workspaceId });
    const homeOffer = await api(s.app, 'POST', '/handoffs', {
      session: await sessionFor(s.t, home),
      body: {
        commandKey: commandKey(),
        kind: 'lease',
        roomId: home.homeRoomId,
        toPrincipalId: r.editor.principalId,
        expectedGeneration: 0,
      },
    });
    expect(homeOffer.status).toBe(403);
  });

  it('the lease length comes from the offer and restarts at accept (Q2)', async () => {
    await reset();
    const h = handoff(await offer({ leaseMinutes: 90 }));
    const row = await s.t.db
      .selectFrom('handoff')
      .select(['created_at', 'lease_expires_at'])
      .where('id', '=', h.id)
      .executeTakeFirstOrThrow();
    expect(row.lease_expires_at!.getTime() - row.created_at.getTime()).toBe(90 * 60_000);
    const accepted = handoff(await accept(h.id));
    const ms =
      new Date(accepted.leaseExpiresAt!).getTime() - new Date(accepted.decidedAt!).getTime();
    expect(ms).toBe(90 * 60_000);
  });
});

describe('generation and idempotency', () => {
  it('a stale expectedGeneration at offer or accept is 409 stale_generation', async () => {
    await reset();
    const stale = await offer({ expectedGeneration: (await gen()) + 5 });
    expect(stale.status).toBe(409);
    expect(errorCode(stale)).toBe('stale_generation');
    const h = handoff(await offer());
    const bad = await accept(h.id, 'editor', (await gen()) + 1);
    expect(bad.status).toBe(409);
    expect(errorCode(bad)).toBe('stale_generation');
    // The stored generation must match as well: a control change after the offer makes it stale.
    await s.t.db
      .updateTable('room')
      .set({ control_generation: (await gen()) + 1 })
      .where('id', '=', r.roomId)
      .execute();
    const late = await accept(h.id);
    expect(errorCode(late)).toBe('stale_generation');
  });

  it('INV-24: an accept replay returns the stored result; another fingerprint is idempotency_mismatch', async () => {
    await reset();
    const h = handoff(await offer());
    const key = commandKey();
    const g = await gen();
    const first = await act(h.id, 'accept', 'editor', { expectedGeneration: g });
    const again = await api(s.app, 'POST', `/handoffs/${h.id}/accept`, {
      session: sess.editor!,
      body: { commandKey: first.status === 200 ? key : key, expectedGeneration: g },
    });
    expect(first.status).toBe(200);
    expect(again.status).toBe(409);
    const k2 = commandKey();
    const h2Reset = await act(h.id, 'return', 'editor');
    expect(h2Reset.status).toBe(200);
    const h2 = handoff(await offer());
    const g2 = await gen();
    const r1 = await api(s.app, 'POST', `/handoffs/${h2.id}/accept`, {
      session: sess.editor!,
      body: { commandKey: k2, expectedGeneration: g2 },
    });
    const r2 = await api(s.app, 'POST', `/handoffs/${h2.id}/accept`, {
      session: sess.editor!,
      body: { commandKey: k2, expectedGeneration: g2 },
    });
    expect(r2.status).toBe(200);
    expect(r2.body).toEqual(r1.body);
    const mismatch = await api(s.app, 'POST', `/handoffs/${h2.id}/accept`, {
      session: sess.editor!,
      body: { commandKey: k2, expectedGeneration: g2 + 1 },
    });
    expect(errorCode(mismatch)).toBe('idempotency_mismatch');
  });

  it('concurrent accept vs cancel: exactly one wins and the state is consistent', async () => {
    for (let i = 0; i < 8; i++) {
      await reset();
      const g0 = await gen();
      const h = handoff(await offer());
      const [a, c] = await Promise.all([
        act(h.id, 'accept', 'editor', { expectedGeneration: g0 }),
        act(h.id, 'cancel', 'lead'),
      ]);
      expect([a.status, c.status].sort()).toEqual([200, 200].slice(0, 0).concat([200, 409]));
      const state = (await api(s.app, 'GET', `/handoffs/${h.id}`, { session: sess.lead! }))
        .body as {
        state: string;
      };
      if (a.status === 200) {
        expect(state.state).toBe('active');
        expect(await gen()).toBe(g0 + 1);
      } else {
        expect(state.state).toBe('cancelled');
        expect(await gen()).toBe(g0);
      }
    }
  });
});

describe('visibility (INV-02, INV-26) and access loss (Q10)', () => {
  it('a non-party in the room gets 404; another workspace gets 404 on GET and accept', async () => {
    await reset();
    const h = handoff(await offer());
    expect((await api(s.app, 'GET', `/handoffs/${h.id}`, { session: sess.member! })).status).toBe(
      404,
    );
    expect((await api(s.app, 'GET', `/handoffs/${h.id}`, { session: sess.editor! })).status).toBe(
      200,
    );
    const ws = await twoWorkspaces(s.t.db);
    const foreign = await sessionFor(s.t, ws.b.outsider);
    expect((await api(s.app, 'GET', `/handoffs/${h.id}`, { session: foreign })).status).toBe(404);
    const acc = await api(s.app, 'POST', `/handoffs/${h.id}/accept`, {
      session: foreign,
      body: { commandKey: commandKey(), expectedGeneration: 0 },
    });
    expect(acc.status).toBe(404);
    const list = await api(s.app, 'GET', '/handoffs?mine=1', { session: sess.editor! });
    expect((list.body as { items: { id: string }[] }).items.map((i) => i.id)).toContain(h.id);
    const home = await api(s.app, 'GET', '/home', { session: sess.editor! });
    expect(
      (home.body as { openHandoffs: { id: string }[] }).openHandoffs.map((i) => i.id),
    ).toContain(h.id);
  });

  it('a recipient removed from the room: the offer is cancelled and its notification no longer opens', async () => {
    await reset();
    const h = handoff(await offer());
    const n = await s.t.db
      .selectFrom('notification')
      .select('id')
      .where('dedupe_key', '=', `handoff.offered:${h.id}`)
      .executeTakeFirstOrThrow();
    const open = await api(s.app, 'POST', `/notifications/${n.id}/open`, {
      session: sess.editor!,
      body: { commandKey: commandKey() },
    });
    expect(open.status).toBe(200);
    const rm = await api(s.app, 'DELETE', `/rooms/${r.roomId}/members/${r.editor.principalId}`, {
      session: sess.lead!,
      body: { commandKey: commandKey() },
    });
    expect(rm.status).toBeLessThan(300);
    const row = await s.t.db
      .selectFrom('handoff')
      .select('state')
      .where('id', '=', h.id)
      .executeTakeFirstOrThrow();
    expect(row.state).toBe('cancelled');
    const reopen = await api(s.app, 'POST', `/notifications/${n.id}/open`, {
      session: sess.editor!,
      body: { commandKey: commandKey() },
    });
    expect(reopen.status).toBe(404);
    await s.t.db
      .insertInto('room_member')
      .values({
        workspace_id: r.workspaceId,
        room_id: r.roomId,
        principal_id: r.editor.principalId,
        access: 'direct',
        roles: ['editor'],
        added_by: r.lead.principalId,
      })
      .execute();
  });

  it('a holder removed from the room: the lease is revoked, control falls back, generation + 1', async () => {
    await reset();
    const g0 = await gen();
    const h = handoff(await offer());
    await accept(h.id);
    await api(s.app, 'DELETE', `/rooms/${r.roomId}/members/${r.editor.principalId}`, {
      session: sess.lead!,
      body: { commandKey: commandKey() },
    });
    const row = await s.t.db
      .selectFrom('handoff')
      .select('state')
      .where('id', '=', h.id)
      .executeTakeFirstOrThrow();
    expect(row.state).toBe('revoked');
    expect((await roomOf()).controller?.id).toBe(r.lead.principalId);
    expect(await gen()).toBe(g0 + 2);
    await s.t.db
      .insertInto('room_member')
      .values({
        workspace_id: r.workspaceId,
        room_id: r.roomId,
        principal_id: r.editor.principalId,
        access: 'direct',
        roles: ['editor'],
        added_by: r.lead.principalId,
      })
      .execute();
  });
});

describe('expiry job (INV-24)', () => {
  it('an overdue lease expires once; a second run is a no-op; a returned lease is a no-op', async () => {
    await reset();
    const g0 = await gen();
    const h = handoff(await offer());
    await accept(h.id);
    await s.t.db
      .updateTable('handoff')
      .set({ lease_expires_at: new Date(Date.now() - 1000) })
      .where('id', '=', h.id)
      .execute();
    expect(await expireHandoff(s.t.db, h.id, 'lease')).toBe('expired');
    expect(await expireHandoff(s.t.db, h.id, 'lease')).toBe('noop');
    expect(await gen()).toBe(g0 + 2);
    expect((await roomOf()).controller?.id).toBe(r.lead.principalId);

    const h2 = handoff(await offer());
    await accept(h2.id);
    await act(h2.id, 'return', 'editor');
    const g = await gen();
    expect(await expireHandoff(s.t.db, h2.id, 'lease')).toBe('noop');
    expect(await gen()).toBe(g);
  });

  it('an overdue offer expires and resolves the recipient P1', async () => {
    await reset();
    const h = handoff(await offer());
    expect(await expireHandoff(s.t.db, h.id, 'offer')).toBe('noop');
    await s.t.db
      .updateTable('handoff')
      .set({ offer_expires_at: new Date(Date.now() - 1000) })
      .where('id', '=', h.id)
      .execute();
    expect(await expireHandoff(s.t.db, h.id, 'offer')).toBe('expired');
    const n = await s.t.db
      .selectFrom('notification')
      .select('state')
      .where('dedupe_key', '=', `handoff.offered:${h.id}`)
      .executeTakeFirstOrThrow();
    expect(n.state).toBe('resolved');
  });
});

describe('INV-15: a lease never touches approvals; approving needs publisher', () => {
  it('accept, return, revoke and expiry leave the approval active; the holder cannot approve, the publisher can', async () => {
    await reset();
    const draft = ArtifactDto.parse(
      (
        await api(s.app, 'POST', `/rooms/${r.roomId}/artifacts`, {
          session: sess.lead!,
          body: {
            commandKey: commandKey(),
            controlGeneration: await gen(),
            title: 'U',
            body: 'v1',
          },
        })
      ).body,
    );
    const proposed = await api(s.app, 'POST', `/artifacts/${draft.id}/actions`, {
      session: sess.lead!,
      body: {
        commandKey: commandKey(),
        controlGeneration: await gen(),
        connector: 'jira',
        operation: 'comment.create',
        target: { issueKey: 'CKO-1' },
        audience: { issue: true },
      },
    });
    expect(proposed.status).toBe(201);
    const action = ActionDto.parse(proposed.body);
    const body = {
      artifactRevisionId: action.artifactRevisionId,
      target: action.target,
      audience: action.audience,
    };
    const h = handoff(await offer());
    await accept(h.id);
    const denied = await api(s.app, 'POST', `/actions/${action.id}/approve`, {
      session: sess.editor!,
      body: { commandKey: commandKey(), ...body },
    });
    expect(denied.status).toBe(403);
    const ok = await api(s.app, 'POST', `/actions/${action.id}/approve`, {
      session: sess.publisher!,
      body: { commandKey: commandKey(), ...body },
    });
    expect(ok.status).toBe(201);
    const states = async () =>
      (
        await s.t.db
          .selectFrom('approval')
          .select('state')
          .where('action_id', '=', action.id)
          .execute()
      ).map((a) => a.state);
    expect(await states()).toEqual(['active']);
    await act(h.id, 'return', 'editor');
    expect(await states()).toEqual(['active']);
    const h2 = handoff(await offer());
    await accept(h2.id);
    await act(h2.id, 'revoke', 'lead');
    expect(await states()).toEqual(['active']);
    const h3 = handoff(await offer());
    await accept(h3.id);
    await s.t.db
      .updateTable('handoff')
      .set({ lease_expires_at: new Date(Date.now() - 1000) })
      .where('id', '=', h3.id)
      .execute();
    await expireHandoff(s.t.db, h3.id, 'lease');
    expect(await states()).toEqual(['active']);
    const holds = await s.t.db
      .selectFrom('hold')
      .select('state')
      .where('action_id', '=', action.id)
      .where('state', '=', 'cleared')
      .execute();
    expect(holds).toEqual([]);
  });
});
