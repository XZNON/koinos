import * as tk from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { approvedSend, demoRoom, startDemoKit, type DemoKit } from './demo-helpers.js';
import { api, commandKey, sessionFor } from './helpers.js';

let kit: DemoKit;
beforeAll(async () => {
  kit = await startDemoKit(tk);
});
afterAll(async () => {
  await kit.s.close();
});

describe('INV-29 INV-01 persona task and hold writes', () => {
  it('a persona creates and updates a task and places a hold: actor Ben, real person recorded; confirm stays 403', async () => {
    const m = await demoRoom(kit.tk, kit.s.t.db);
    const send = await approvedSend(kit, m.r);
    // Ben leads and controls the room so the task writes are his to make.
    await kit.s.t.db
      .updateTable('room')
      .set({ lead_principal_id: m.ben.principalId, controller_principal_id: m.ben.principalId })
      .where('id', '=', m.r.roomId)
      .execute();
    const cookie = await sessionFor(kit.s.t, m.r.lead);
    await api(kit.s.app, 'POST', '/demo/act-as', {
      session: cookie,
      body: { principalId: m.ben.principalId },
    });
    const gen = (
      await kit.s.t.db
        .selectFrom('room')
        .select('control_generation')
        .where('id', '=', m.r.roomId)
        .executeTakeFirstOrThrow()
    ).control_generation;
    const created = await api(kit.s.app, 'POST', `/rooms/${m.r.roomId}/tasks`, {
      session: cookie,
      body: {
        commandKey: commandKey(),
        controlGeneration: gen,
        kind: 'work',
        title: 'Persona task',
        brief: 'b',
        expectedResult: 'r',
      },
    });
    expect(created.status).toBe(201);
    const task = created.body as { id: string; version: number };
    const updated = await api(kit.s.app, 'PATCH', `/tasks/${task.id}`, {
      session: cookie,
      body: {
        commandKey: commandKey(),
        controlGeneration: gen,
        version: task.version,
        title: 'Renamed',
      },
    });
    expect(updated.status).toBe(200);
    const hold = await api(kit.s.app, 'POST', `/actions/${send.action.id}/holds`, {
      session: cookie,
      body: { commandKey: commandKey(), reason: 'Wait for QA' },
    });
    expect(hold.status).toBe(201);
    const row = await kit.s.t.db
      .selectFrom('task')
      .select('created_by')
      .where('id', '=', task.id)
      .executeTakeFirstOrThrow();
    expect(row.created_by).toBe(m.ben.principalId);
    const held = await kit.s.t.db
      .selectFrom('hold')
      .select('placed_by')
      .where('action_id', '=', send.action.id)
      .executeTakeFirstOrThrow();
    expect(held.placed_by).toBe(m.ben.principalId);
    const evs = await kit.s.t.db
      .selectFrom('event')
      .select(['kind', 'actor_principal_id', 'real_principal_id'])
      .where('workspace_id', '=', m.r.workspaceId)
      .where('kind', 'in', ['task.created', 'task.updated', 'hold.placed'])
      .execute();
    expect(new Set(evs.map((e) => e.kind))).toEqual(
      new Set(['task.created', 'task.updated', 'hold.placed']),
    );
    for (const e of evs) {
      expect(e.actor_principal_id).toBe(m.ben.principalId);
      expect(e.real_principal_id).toBe(m.r.lead.principalId);
    }
    const confirm = await api(kit.s.app, 'POST', `/actions/${send.action.id}/confirm`, {
      session: cookie,
      body: { commandKey: commandKey(), approvalId: send.approvalId },
    });
    expect(confirm.status).toBe(403);
  });

  it('DN-15 a fault armed for one installation never drops the reply of another', async () => {
    const a = await demoRoom(kit.tk, kit.s.t.db);
    const b = await demoRoom(kit.tk, kit.s.t.db);
    const xa = await approvedSend(kit, a.r);
    const xb = await approvedSend(kit, b.r);
    const fit = (r: typeof a.r) => ({
      installationId: r.installationId!,
      accountId: r.publisherAccountId,
    });
    const armed = await kit.s.fit('POST', '/api/v1/demo/faults', {
      fit: fit(a.r),
      body: { commandKey: commandKey(), kind: 'drop_next_jira_reply' },
    });
    expect(armed.status).toBe(204);
    const sendB = await kit.s.fit('POST', `/api/v1/actions/${xb.action.id}/confirm`, {
      fit: fit(b.r),
      body: { commandKey: commandKey(), approvalId: xb.approvalId },
    });
    expect(sendB.body).toMatchObject({ state: 'posted' });
    expect(kit.faults.isArmed(a.r.cloudId!)).toBe(true);
    const sendA = await kit.s.fit('POST', `/api/v1/actions/${xa.action.id}/confirm`, {
      fit: fit(a.r),
      body: { commandKey: commandKey(), approvalId: xa.approvalId },
    });
    expect(sendA.body).toMatchObject({ state: 'unknown' });
  });
});
