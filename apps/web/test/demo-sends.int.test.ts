import { ActionDto } from '@koinos/contracts';
import * as tk from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { approvedSend, demoRoom, fitFor, startDemoKit, type DemoKit } from './demo-helpers.js';
import { api, commandKey, errorCode, sessionFor } from './helpers.js';

let kit: DemoKit;
beforeAll(async () => {
  kit = await startDemoKit(tk);
});
afterAll(async () => {
  await kit.s.close();
});

const row = (id: string) =>
  kit.s.t.db.selectFrom('action').selectAll().where('id', '=', id).executeTakeFirstOrThrow();

describe('INV-29 INV-12 a persona never approves or confirms', () => {
  it('approve, confirm, send-again and check-again as Ben are 403 and nothing is sent', async () => {
    const d = await demoRoom(kit.tk, kit.s.t.db);
    const { action, approvalId } = await approvedSend(kit, d.r);
    const before = kit.jira.posts();
    const asBen = { fit: fitFor(d.r), headers: { 'x-koinos-act-as': d.ben.principalId } };

    const confirm = await kit.s.fit('POST', `/api/v1/actions/${action.id}/confirm`, {
      ...asBen,
      body: { commandKey: commandKey(), approvalId },
    });
    expect(confirm.status).toBe(403);
    expect(errorCode(confirm)).toBe('forbidden');
    expect((await row(action.id)).state).toBe('proposed');
    expect(kit.jira.posts() - before).toBe(0);
    const approval = await kit.s.t.db
      .selectFrom('approval')
      .select('state')
      .where('id', '=', approvalId)
      .executeTakeFirstOrThrow();
    expect(approval.state).toBe('active');

    const second = await approvedSend(kit, d.r);
    const approve = await kit.s.fit('POST', `/api/v1/actions/${second.action.id}/approve`, {
      ...asBen,
      body: {
        commandKey: commandKey(),
        artifactRevisionId: second.action.artifactRevisionId,
        target: second.action.target,
        audience: second.action.audience,
      },
    });
    expect(approve.status).toBe(403);
    for (const path of ['send-again', 'check-again']) {
      const res = await kit.s.fit('POST', `/api/v1/actions/${action.id}/${path}`, {
        ...asBen,
        body: { commandKey: commandKey(), acknowledgeDuplicate: true },
      });
      expect(res.status, path).toBe(403);
    }

    // Cookie persona: the same refusals.
    const cookie = await sessionFor(kit.s.t, d.r.lead);
    await api(kit.s.app, 'POST', '/demo/act-as', {
      session: cookie,
      body: { principalId: d.ben.principalId },
    });
    const viaCookie = await api(kit.s.app, 'POST', `/actions/${action.id}/confirm`, {
      session: cookie,
      body: { commandKey: commandKey(), approvalId },
    });
    expect(viaCookie.status).toBe(403);
    expect(kit.jira.posts() - before).toBe(0);
  });

  it('ActionDto.viewer is all false for Ben and true for the real publisher', async () => {
    const d = await demoRoom(kit.tk, kit.s.t.db);
    const { action } = await approvedSend(kit, d.r);
    const ben = await kit.s.fit('GET', `/api/v1/actions/${action.id}`, {
      fit: fitFor(d.r),
      headers: { 'x-koinos-act-as': d.ben.principalId },
    });
    expect(ben.status).toBe(200);
    expect(ActionDto.parse(ben.body).viewer).toMatchObject({
      canApprove: false,
      canConfirm: false,
      canSendAgain: false,
      canCheckAgain: false,
    });
    const real = await kit.s.fit('GET', `/api/v1/actions/${action.id}`, { fit: fitFor(d.r) });
    expect(ActionDto.parse(real.body).viewer.canConfirm).toBe(true);
  });
});
