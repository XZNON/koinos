import {
  acceptHandoffCommand,
  claimRun,
  expireHandoff,
  offerHandoffCommand,
  postMessageCommand,
} from '@koinos/core';
import { roomWithMaster } from '@koinos/testkit';
import {
  claimedRun,
  createTestDb,
  startWebApp,
  type TestDb,
  type WebApp,
} from '@koinos/testkit/web-app';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { callTool } from './helpers.js';

let t: TestDb;
let web: WebApp;
beforeAll(async () => {
  t = await createTestDb();
  web = await startWebApp(t);
});
afterAll(async () => {
  await web.close();
  await t.destroy();
});

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;
let n = 1000;
const errOf = (r: Awaited<ReturnType<typeof callTool>>) =>
  r.body.result?.structuredContent?.error?.code;

const roomGen = async (roomId: string): Promise<number> =>
  (
    await t.db
      .selectFrom('room')
      .select('control_generation')
      .where('id', '=', roomId)
      .executeTakeFirstOrThrow()
  ).control_generation;

describe('INV-10 and INV-22 across a lease', () => {
  it('INV-10: a non-controller mention gives a read-only run with {get, reply}; its save_draft is forbidden', async () => {
    const f = await roomWithMaster(t.db, { extraMembers: 1 });
    const holder = f.extraMembers[0]!;
    // Leave the lead as controller; the second member is not the controller.
    const out = await postMessageCommand(t.db, holder.actor, f.roomId, {
      commandKey: key(),
      body: 'please draft',
      addressedIds: [f.masterAgentId],
    });
    const request = out.body.replyRequests[0]!;
    expect(request.readOnly).toBe(true);
    const run = await t.db
      .selectFrom('run')
      .select('id')
      .where('reply_request_id', '=', request.id)
      .executeTakeFirstOrThrow();
    const claimed = await claimRun(t.db, run.id);
    if (claimed.status !== 'claimed') throw new Error('not claimed');
    const stored = await t.db
      .selectFrom('run')
      .select(['read_only', 'tool_grant'])
      .where('id', '=', run.id)
      .executeTakeFirstOrThrow();
    expect(stored.read_only).toBe(true);
    expect([...stored.tool_grant].sort()).toEqual(['get', 'reply']);
    const draft = await callTool(
      web.url,
      claimed.token,
      'save_draft',
      { title: 'Plan', base_rev_no: 0, body: 'x' },
      ++n,
    );
    expect(errOf(draft)).toBe('forbidden');
    const reply = await callTool(
      web.url,
      claimed.token,
      'reply',
      { body: 'read-only answer' },
      ++n,
    );
    expect(reply.body.result?.structuredContent?.message_id).toBeDefined();
  });

  it('INV-10 (Q3): a request queued by the controller before a lease accept is claimed read-only', async () => {
    const f = await roomWithMaster(t.db, { extraMembers: 1 });
    const holder = f.extraMembers[0]!;
    const out = await postMessageCommand(t.db, f.person.actor, f.roomId, {
      commandKey: key(),
      body: 'queued before the lease',
      addressedIds: [f.masterAgentId],
    });
    const request = out.body.replyRequests[0]!;
    expect(request.readOnly).toBe(false);
    const offer = await offerHandoffCommand(t.db, f.person.actor, {
      commandKey: key(),
      kind: 'lease',
      roomId: f.roomId,
      toPrincipalId: holder.principalId,
      expectedGeneration: await roomGen(f.roomId),
    });
    await acceptHandoffCommand(t.db, holder.actor, offer.body.id, {
      commandKey: key(),
      expectedGeneration: await roomGen(f.roomId),
    });
    const run = await t.db
      .selectFrom('run')
      .select('id')
      .where('reply_request_id', '=', request.id)
      .executeTakeFirstOrThrow();
    const claimed = await claimRun(t.db, run.id);
    expect(claimed.status).toBe('claimed');
    const stored = await t.db
      .selectFrom('run')
      .select(['read_only', 'tool_grant'])
      .where('id', '=', run.id)
      .executeTakeFirstOrThrow();
    expect(stored.read_only).toBe(true);
    expect(stored.tool_grant).not.toContain('save_draft');
    const req = await t.db
      .selectFrom('reply_request')
      .select('read_only')
      .where('id', '=', request.id)
      .executeTakeFirstOrThrow();
    expect(req.read_only).toBe(true);
  });

  it('INV-22: lease expiry mid-run: save_draft is stale_generation, reply still lands (Q4) and is labelled by its run', async () => {
    const run = await claimedRun(t.db);
    const f = run.fixture;
    // The run was compiled under the lead's control; a lease passes control away and back.
    const holder = (await roomWithMaster(t.db, { workspaceId: f.workspaceId })).person;
    await t.db
      .insertInto('room_member')
      .values({
        workspace_id: f.workspaceId,
        room_id: f.roomId,
        principal_id: holder.principalId,
        access: 'direct',
        added_by: f.person.principalId,
      })
      .execute();
    const offer = await offerHandoffCommand(t.db, f.person.actor, {
      commandKey: key(),
      kind: 'lease',
      roomId: f.roomId,
      toPrincipalId: holder.principalId,
      expectedGeneration: await roomGen(f.roomId),
    });
    await acceptHandoffCommand(t.db, holder.actor, offer.body.id, {
      commandKey: key(),
      expectedGeneration: await roomGen(f.roomId),
    });
    await t.db
      .updateTable('handoff')
      .set({ lease_expires_at: new Date(Date.now() - 1000) })
      .where('id', '=', offer.body.id)
      .execute();
    expect(await expireHandoff(t.db, offer.body.id, 'lease')).toBe('expired');
    const draft = await callTool(
      web.url,
      run.token,
      'save_draft',
      { title: 'Plan', base_rev_no: 0, body: 'x' },
      ++n,
    );
    expect(errOf(draft)).toBe('stale_generation');
    const reply = await callTool(web.url, run.token, 'reply', { body: 'still answers' }, ++n);
    expect(reply.body.result?.structuredContent?.message_id).toBeDefined();
  });
});
