import { sql } from '@koinos/db';
import { FaultStore, settleLateFaults } from '@koinos/core';
import * as tk from '@koinos/testkit';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { WEB_HANDLERS } from '../src/jobs/handlers/index.js';
import { startJobLoop } from '../src/jobs/loop.js';
import {
  approvedSend,
  demoRoom,
  fitFor,
  startDemoKit,
  type DemoKit,
  type DemoRoom,
  type ProposedSend,
} from './demo-helpers.js';
import { api, commandKey, errorCode, sessionFor } from './helpers.js';

let kit: DemoKit;
beforeAll(async () => {
  kit = await startDemoKit(tk);
});
afterAll(async () => {
  await kit.s.close();
});
afterEach(() => {
  kit.jira.failComments(null);
});

const row = (id: string) =>
  kit.s.t.db.selectFrom('action').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
const arm = (d: DemoRoom, key = commandKey()) =>
  kit.s.fit('POST', '/api/v1/demo/faults', {
    fit: fitFor(d.r),
    body: { commandKey: key, kind: 'drop_next_jira_reply' },
  });
const confirm = (d: DemoRoom, x: ProposedSend) =>
  kit.s.fit('POST', `/api/v1/actions/${x.action.id}/confirm`, {
    fit: fitFor(d.r),
    body: { commandKey: commandKey(), approvalId: x.approvalId },
  });
const runJobs = async (): Promise<void> => {
  await kit.s.t.db
    .updateTable('job')
    .set({ run_at: sql<Date>`now() - interval '1 second'` })
    .where('state', '=', 'queued')
    .execute();
  const loop = startJobLoop({
    deps: { db: kit.s.t.db, registry: kit.registry, cache: kit.s.cache },
    handlers: WEB_HANDLERS,
  });
  await loop.tick();
  await loop.stop();
};

describe('DN-15 drop the next Jira reply', () => {
  it('D19: the dropped reply is unknown with a P0, one POST, no automatic resend; reconcile finds it; a second confirm is 409; the next send is posted', async () => {
    const d = await demoRoom(kit.tk, kit.s.t.db);
    const x = await approvedSend(kit, d.r);
    const before = kit.jira.posts();
    expect((await arm(d)).status).toBe(204);
    const res = await confirm(d, x);
    expect(res.body).toMatchObject({ state: 'unknown' });
    expect(kit.jira.posts() - before).toBe(1);
    const p0 = await kit.s.t.db
      .selectFrom('notification')
      .select(['priority', 'principal_id'])
      .where('subject_id', '=', x.action.id)
      .where('kind', '=', 'action.unknown')
      .execute();
    expect(p0).toEqual([{ priority: 0, principal_id: d.r.publisher.principalId }]);
    expect((await confirm(d, x)).status).toBe(409);

    await runJobs();
    expect((await row(x.action.id)).state).toBe('posted');
    expect(kit.jira.posts() - before).toBe(1);

    const y = await approvedSend(kit, d.r);
    expect((await confirm(d, y)).body).toMatchObject({ state: 'posted' });
    expect(kit.jira.posts() - before).toBe(2);
  });

  it('the event names the arming admin, not Jira', async () => {
    const d = await demoRoom(kit.tk, kit.s.t.db);
    const x = await approvedSend(kit, d.r);
    await arm(d);
    await confirm(d, x);
    const ev = await kit.s.t.db
      .selectFrom('event')
      .select(['room_id', 'subject_id', 'actor_principal_id', 'real_principal_id'])
      .where('kind', '=', 'action.fault_injected')
      .where('subject_id', '=', x.action.id)
      .execute();
    expect(ev).toEqual([
      {
        room_id: d.r.roomId,
        subject_id: x.action.id,
        actor_principal_id: d.r.publisher.principalId,
        real_principal_id: d.r.publisher.principalId,
      },
    ]);
  });

  it('stays armed through a not_sent outcome; a replayed commandKey does not re-arm a consumed fault', async () => {
    const d = await demoRoom(kit.tk, kit.s.t.db);
    const x = await approvedSend(kit, d.r);
    const key = commandKey();
    await arm(d, key);
    kit.jira.failComments(429);
    expect((await confirm(d, x)).body).toMatchObject({ state: 'proposed' });
    expect(kit.faults.isArmed(d.r.cloudId!)).toBe(true);
    kit.jira.failComments(null);
    const y = await approvedSend(kit, d.r);
    expect((await confirm(d, y)).body).toMatchObject({ state: 'unknown' });
    expect(kit.faults.isArmed(d.r.cloudId!)).toBe(false);
    expect((await arm(d, key)).status).toBe(204);
    expect(kit.faults.isArmed(d.r.cloudId!)).toBe(false);
  });

  it('DN-15 INV-29 faults need the real person, demo mode and a live installation', async () => {
    const d = await demoRoom(kit.tk, kit.s.t.db);
    const asBen = await kit.s.fit('POST', '/api/v1/demo/faults', {
      fit: fitFor(d.r),
      headers: { 'x-koinos-act-as': d.ben.principalId },
      body: { commandKey: commandKey(), kind: 'drop_next_jira_reply' },
    });
    expect(asBen.status).toBe(404);
    const member = await sessionFor(kit.s.t, d.r.member);
    const nonAdmin = await api(kit.s.app, 'POST', '/demo/faults', {
      session: member,
      body: { commandKey: commandKey(), kind: 'drop_next_jira_reply' },
    });
    expect(nonAdmin.status).toBe(404);
    await kit.s.t.db
      .updateTable('forge_installation')
      .set({ revoked_at: new Date() })
      .where('workspace_id', '=', d.r.workspaceId)
      .execute();
    const lead = await sessionFor(kit.s.t, d.r.lead);
    const none = await api(kit.s.app, 'POST', '/demo/faults', {
      session: lead,
      body: { commandKey: commandKey(), kind: 'drop_next_jira_reply' },
    });
    expect(none.status).toBe(422);
    expect(errorCode(none)).toBe('connector_unavailable');
  });

  it('DN-15 a fault is consumed exactly once when two sends of one installation race', async () => {
    const d = await demoRoom(kit.tk, kit.s.t.db);
    const [a, b] = [await approvedSend(kit, d.r), await approvedSend(kit, d.r)];
    const before = kit.jira.posts();
    await arm(d);
    const [ra, rb] = await Promise.all([confirm(d, a), confirm(d, b)]);
    const states = [ra, rb].map((r) => (r.body as { state: string }).state).sort();
    expect(states).toEqual(['posted', 'unknown']);
    expect(kit.jira.posts() - before).toBe(2);
    expect(
      await kit.s.t.db
        .selectFrom('event')
        .select('id')
        .where('kind', '=', 'action.fault_injected')
        .where('workspace_id', '=', d.r.workspaceId)
        .execute(),
    ).toHaveLength(1);
  });
});

describe('DN-15 a drop whose action left dispatching first is still audited', () => {
  it('INV-17 the fault event is written for a late drop, once, naming the arming admin', async () => {
    const d = await demoRoom(kit.tk, kit.s.t.db);
    const x = await approvedSend(kit, d.r);
    const y = await approvedSend(kit, d.r);
    const req = (actionId: string) =>
      ({ actionId, target: { cloudId: d.r.cloudId!, issueKey: 'CKO-1' } }) as Parameters<
        FaultStore['filter']
      >[0];
    const by = { workspaceId: d.r.workspaceId, principalId: d.r.publisher.principalId };
    const eventsOf = (id: string) =>
      kit.s.t.db
        .selectFrom('event')
        .select(['actor_principal_id', 'real_principal_id', 'room_id'])
        .where('kind', '=', 'action.fault_injected')
        .where('subject_id', '=', id)
        .execute();
    const setState = (id: string, state: 'cancelled' | 'dispatching') =>
      kit.s.t.db
        .updateTable('action')
        .set({ state, claimed_by: d.r.publisher.principalId, claimed_at: new Date() })
        .where('id', '=', id)
        .execute();
    // The action left `dispatching` (here: cancelled) before the dropped reply returned.
    await setState(x.action.id, 'cancelled');
    kit.faults.arm(d.r.cloudId!, by);
    expect(kit.faults.filter(req(x.action.id))).toBe('drop');
    await settleLateFaults(kit.s.t.db, kit.faults);
    expect(await eventsOf(x.action.id)).toEqual([
      {
        ...{ actor_principal_id: by.principalId, real_principal_id: by.principalId },
        room_id: d.r.roomId,
      },
    ]);
    await settleLateFaults(kit.s.t.db, kit.faults);
    expect(await eventsOf(x.action.id)).toHaveLength(1);

    // An action still dispatching is left to its dispatch-end hook.
    await setState(y.action.id, 'dispatching');
    kit.faults.arm(d.r.cloudId!, by);
    expect(kit.faults.filter(req(y.action.id))).toBe('drop');
    await settleLateFaults(kit.s.t.db, kit.faults);
    expect(await eventsOf(y.action.id)).toHaveLength(0);
    expect(kit.faults.takeDropped(y.action.id)).toBeDefined();
  });
});

describe('DN-15 the production onSend hook audits a late drop', () => {
  it('INV-17 any HTTP request after a late drop writes exactly one action.fault_injected naming the arming admin', async () => {
    const d = await demoRoom(kit.tk, kit.s.t.db);
    const x = await approvedSend(kit, d.r);
    const by = { workspaceId: d.r.workspaceId, principalId: d.r.publisher.principalId };
    await kit.s.t.db
      .updateTable('action')
      .set({ state: 'cancelled', claimed_by: by.principalId, claimed_at: new Date() })
      .where('id', '=', x.action.id)
      .execute();
    kit.faults.arm(d.r.cloudId!, by);
    const req = {
      actionId: x.action.id,
      target: { cloudId: d.r.cloudId!, issueKey: 'CKO-1' },
    } as Parameters<FaultStore['filter']>[0];
    expect(kit.faults.filter(req)).toBe('drop');
    const events = () =>
      kit.s.t.db
        .selectFrom('event')
        .select(['actor_principal_id', 'real_principal_id'])
        .where('kind', '=', 'action.fault_injected')
        .where('subject_id', '=', x.action.id)
        .execute();
    expect(await events()).toHaveLength(0);
    const res = await kit.s.fit('GET', '/api/v1/auth/session', { fit: fitFor(d.r) });
    expect(res.status).toBe(200);
    await kit.s.fit('GET', '/api/v1/auth/session', { fit: fitFor(d.r) });
    expect(await events()).toEqual([
      { actor_principal_id: by.principalId, real_principal_id: by.principalId },
    ]);
  });
});

describe('DN-15 FaultStore', () => {
  it('is scoped per installation cloudId and consumes once', () => {
    const f = new FaultStore();
    const req = (cloudId: string, actionId: string) =>
      ({ actionId, target: { cloudId, issueKey: 'A-1' } }) as Parameters<FaultStore['filter']>[0];
    f.arm('cloud-a', { workspaceId: 'w', principalId: 'p' });
    expect(f.filter(req('cloud-b', 'x'))).toBe('pass');
    expect(f.filter(req('cloud-a', 'y'))).toBe('drop');
    expect(f.filter(req('cloud-a', 'z'))).toBe('pass');
    expect(f.takeDropped('y')).toEqual({ workspaceId: 'w', principalId: 'p' });
    expect(f.takeDropped('y')).toBeUndefined();
  });
});
