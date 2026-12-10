import * as tk from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startDemoKit, type DemoKit } from './demo-helpers.js';
import { api, commandKey, errorCode, sessionFor, sessionOf } from './helpers.js';

let kit: DemoKit;
let off: DemoKit;
beforeAll(async () => {
  kit = await startDemoKit(tk);
  off = await startDemoKit(tk, { demoModeAllowed: false }, kit.s.t);
});
afterAll(async () => {
  await off.s.close();
  await kit.s.close();
});

/** An empty Forge workspace with a live installation, its admin and the "Koinos" system principal. */
async function emptyForgeWorkspace() {
  const { a } = await tk.forgeInstallationPair(kit.s.t.db);
  await kit.s.t.db
    .insertInto('principal')
    .values({ workspace_id: a.workspaceId, kind: 'system', display_name: 'Koinos' })
    .execute();
  return { ...a, fit: { installationId: a.installationId, accountId: a.accountId } };
}

const body = (issueKey = 'CKO-1', key = commandKey()) => ({ commandKey: key, issueKey });
const setup = (w: { fit: { installationId: string; accountId: string } }, b: unknown) =>
  kit.s.fit('POST', '/api/v1/demo/setup', { fit: w.fit, body: b });

const demoMode = async (workspaceId: string) =>
  (
    await kit.s.t.db
      .selectFrom('workspace')
      .select('demo_mode')
      .where('id', '=', workspaceId)
      .executeTakeFirstOrThrow()
  ).demo_mode;

describe('DN-14 POST /demo/setup', () => {
  it('INV-29 env flag off: setup is 404 for FIT and cookie, and writes nothing', async () => {
    const w = await emptyForgeWorkspace();
    const res = await off.s.fit('POST', '/api/v1/demo/setup', { fit: w.fit, body: body() });
    expect(res.status).toBe(404);
    const member = await tk.memberWithHome(kit.s.t.db, {
      workspaceId: w.workspaceId,
      isAdmin: true,
    });
    const cookie = await sessionFor(kit.s.t, member);
    const viaCookie = await api(off.s.app, 'POST', '/demo/setup', {
      session: cookie,
      body: body(),
    });
    expect(viaCookie.status).toBe(404);
    expect(await demoMode(w.workspaceId)).toBe(false);
  });

  it('INV-29 a non-admin caller gets 404', async () => {
    const w = await emptyForgeWorkspace();
    const member = await tk.memberWithHome(kit.s.t.db, { workspaceId: w.workspaceId });
    const cookie = await sessionFor(kit.s.t, member);
    const res = await api(kit.s.app, 'POST', '/demo/setup', { session: cookie, body: body() });
    expect(res.status).toBe(404);
    expect(await demoMode(w.workspaceId)).toBe(false);
  });

  it('DN-14 no live Forge installation is 422 connector_unavailable', async () => {
    const w = await emptyForgeWorkspace();
    await kit.s.t.db
      .updateTable('forge_installation')
      .set({ revoked_at: new Date() })
      .where('workspace_id', '=', w.workspaceId)
      .execute();
    const member = await tk.memberWithHome(kit.s.t.db, {
      workspaceId: w.workspaceId,
      isAdmin: true,
    });
    const cookie = await sessionFor(kit.s.t, member);
    const res = await api(kit.s.app, 'POST', '/demo/setup', { session: cookie, body: body() });
    expect(res.status).toBe(422);
    expect(errorCode(res)).toBe('connector_unavailable');
    expect(await demoMode(w.workspaceId)).toBe(false);
  });

  it('DN-14 an issue the viewer cannot read is 400 validation_failed naming issueKey, and nothing is written', async () => {
    const w = await emptyForgeWorkspace();
    const res = await setup(w, body('NOPE-404'));
    expect(res.status).toBe(400);
    expect(errorCode(res)).toBe('validation_failed');
    expect(JSON.stringify(res.body)).toContain('issueKey');
    expect(await demoMode(w.workspaceId)).toBe(false);
    const bad = await setup(w, body('not a key'));
    expect(bad.status).toBe(400);
  });

  it('DN-14 seeds the workspace once: 201, replay is the same 201, a new key is 409, a persona cannot set up', async () => {
    const w = await emptyForgeWorkspace();
    const key = commandKey();
    const first = await setup(w, body('CKO-1', key));
    expect(first.status).toBe(201);
    const houseId = (first.body as { houseId: string }).houseId;
    const house = await kit.s.t.db
      .selectFrom('house')
      .select('name')
      .where('id', '=', houseId)
      .executeTakeFirstOrThrow();
    expect(house.name).toBe('Checkout');
    expect(await demoMode(w.workspaceId)).toBe(true);

    const replay = await setup(w, body('CKO-1', key));
    expect(replay).toMatchObject({ status: 201, body: { houseId } });
    const again = await setup(w, body('CKO-1'));
    expect(again.status).toBe(409);
    expect(errorCode(again)).toBe('conflict');

    const ben = await kit.s.t.db
      .selectFrom('principal')
      .select('id')
      .where('workspace_id', '=', w.workspaceId)
      .where('display_name', '=', 'Ben')
      .executeTakeFirstOrThrow();
    const asBen = await kit.s.fit('POST', '/api/v1/demo/setup', {
      fit: w.fit,
      headers: { 'x-koinos-act-as': ben.id },
      body: body(),
    });
    expect(asBen.status).toBe(404);

    const session = await kit.s.fit('GET', '/api/v1/auth/session', { fit: w.fit });
    expect(sessionOf(session).workspace.demoMode).toBe(true);
  });

  it('INV-29 the seeded workspace needs both flags for demo routes: env off is 404 on personas', async () => {
    const w = await emptyForgeWorkspace();
    await setup(w, body());
    const res = await off.s.fit('GET', '/api/v1/demo/personas', { fit: w.fit });
    expect(res.status).toBe(404);
    const on = await kit.s.fit('GET', '/api/v1/demo/personas', { fit: w.fit });
    expect(on.status).toBe(200);
    expect((on.body as { displayName: string }[]).map((p) => p.displayName).sort()).toEqual([
      'Ben',
      'Casey',
    ]);
  });
});
