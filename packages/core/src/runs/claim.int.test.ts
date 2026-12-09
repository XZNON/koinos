import { createHash } from 'node:crypto';
import type { RunError } from '@koinos/contracts';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { roomWithMaster, type RoomWithMaster } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postMessageCommand } from '../chat/messages.js';
import { claimRun } from './claim.js';
import { endRun } from './end.js';
import { markRunReady } from './ready.js';
import { authenticateRunToken } from './token.js';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;

/** A mention of the master; returns the queued run's ID and its request ID. */
async function mention(f: RoomWithMaster, text = 'what is the plan?') {
  const out = await postMessageCommand(t.db, f.person.actor, f.roomId, {
    commandKey: key(),
    body: text,
    addressedIds: [f.masterAgentId],
  });
  const rr = out.body.replyRequests[0];
  const run = await t.db
    .selectFrom('run')
    .select('id')
    .where('reply_request_id', '=', rr?.id ?? '')
    .executeTakeFirstOrThrow();
  return { runId: run.id, requestId: rr?.id ?? '', messageId: out.body.message.id };
}

const runRow = (id: string) =>
  t.db.selectFrom('run').selectAll().where('id', '=', id).executeTakeFirstOrThrow();

describe('claimRun', () => {
  it('INV-30 claim mints the token, stores only its hash, and sets run starting and request running in one transaction', async () => {
    const f = await roomWithMaster(t.db);
    const { runId, requestId } = await mention(f);
    const result = await claimRun(t.db, runId);
    if (result.status !== 'claimed') throw new Error(result.status);
    expect(result.token.startsWith('kr_')).toBe(true);
    const run = await runRow(runId);
    expect(run.state).toBe('starting');
    expect(run.token_hash?.equals(createHash('sha256').update(result.token).digest())).toBe(true);
    expect(run.token_hash?.toString('utf8')).not.toContain(result.token);
    const rr = await t.db
      .selectFrom('reply_request')
      .select('state')
      .where('id', '=', requestId)
      .executeTakeFirstOrThrow();
    expect(rr.state).toBe('running');
    const auth = await authenticateRunToken(t.db, result.token);
    expect(auth).toMatchObject({
      runId,
      audienceRoomId: f.roomId,
      actingForPrincipalId: f.person.principalId,
    });
    expect(await authenticateRunToken(t.db, 'kr_nope')).toBeNull();
    expect(await markRunReady(t.db, runId)).toBe(true);
    expect(await markRunReady(t.db, runId)).toBe(false);
    expect((await runRow(runId)).state).toBe('running');
  });

  it('the manifest has sources[].reason = section name, the digest, tool_grant and control_generation', async () => {
    const f = await roomWithMaster(t.db);
    await postMessageCommand(t.db, f.person.actor, f.roomId, {
      commandKey: key(),
      body: 'earlier chat',
      addressedIds: [],
    });
    const { runId, messageId } = await mention(f, 'the question');
    const result = await claimRun(t.db, runId);
    if (result.status !== 'claimed') throw new Error(result.status);
    const manifest = await t.db
      .selectFrom('manifest')
      .selectAll()
      .where('run_id', '=', runId)
      .executeTakeFirstOrThrow();
    const sources = manifest.sources as unknown as { kind: string; id: string; reason: string }[];
    expect(sources.map((s) => s.reason)).toEqual(['direction', 'frame', 'history']);
    expect(sources[1]).toMatchObject({ kind: 'message', id: messageId });
    expect(manifest.digest.equals(createHash('sha256').update(manifest.context).digest())).toBe(
      true,
    );
    expect(manifest.context).toBe(result.context);
    expect(manifest.context).toContain('<untrusted>');
    const run = await runRow(runId);
    expect(run.tool_grant.sort()).toEqual([
      'ask',
      'delegate',
      'direct_task',
      'get',
      'propose_decision',
      'propose_send',
      'reply',
      'save_draft',
    ]);
    expect(run.control_generation).toBe(0);
    expect(manifest.audience_principal_ids).toContain(f.person.principalId);
    expect(manifest.audience_principal_ids).toContain(f.masterAgentId);
  });

  it('INV-30 claiming a cancelled request → run failed(superseded) with token_revoked_at and no token', async () => {
    const f = await roomWithMaster(t.db);
    const { runId, requestId } = await mention(f);
    await t.db
      .updateTable('reply_request')
      .set({ state: 'cancelled' })
      .where('id', '=', requestId)
      .execute();
    const result = await claimRun(t.db, runId);
    expect(result.status).toBe('superseded');
    const run = await runRow(runId);
    expect(run).toMatchObject({ state: 'failed', error: 'superseded', token_hash: null });
    expect(run.token_revoked_at).not.toBeNull();
  });

  it('INV-30 every end path sets token_revoked_at in the same transaction', async () => {
    const ends: { outcome: 'completed' | 'failed' | 'stopped'; error?: RunError }[] = [
      { outcome: 'completed' },
      { outcome: 'failed', error: 'nonzero_exit' },
      { outcome: 'failed', error: 'start_timeout' },
      { outcome: 'failed', error: 'wall_clock' },
      { outcome: 'failed', error: 'worker_restart' },
      { outcome: 'stopped' },
    ];
    for (const end of ends) {
      const f = await roomWithMaster(t.db);
      const { runId, requestId } = await mention(f);
      const claimed = await claimRun(t.db, runId);
      if (claimed.status !== 'claimed') throw new Error(claimed.status);
      expect(await endRun(t.db, { runId, ...end })).toBe(true);
      const run = await runRow(runId);
      expect(run.state).toBe(end.outcome);
      expect(run.token_revoked_at).not.toBeNull();
      expect(await authenticateRunToken(t.db, claimed.token)).toBeNull();
      const rr = await t.db
        .selectFrom('reply_request')
        .select('state')
        .where('id', '=', requestId)
        .executeTakeFirstOrThrow();
      // No reply was posted: a normal exit is `declined`, anything else `failed`.
      expect(rr.state).toBe(end.outcome === 'completed' ? 'declined' : 'failed');
      expect(await endRun(t.db, { runId, ...end })).toBe(false);
    }
  });

  it('a completed run that posted a reply settles its request answered', async () => {
    const f = await roomWithMaster(t.db);
    const { runId, requestId, messageId } = await mention(f);
    const claimed = await claimRun(t.db, runId);
    if (claimed.status !== 'claimed') throw new Error(claimed.status);
    await t.db
      .insertInto('message')
      .values({
        workspace_id: f.workspaceId,
        room_id: f.roomId,
        seq: '9999',
        author_principal_id: f.masterAgentId,
        real_principal_id: f.masterAgentId,
        reply_to_id: messageId,
        body: 'an answer',
        run_id: runId,
      })
      .execute();
    await endRun(t.db, { runId, outcome: 'completed' });
    const rr = await t.db
      .selectFrom('reply_request')
      .select('state')
      .where('id', '=', requestId)
      .executeTakeFirstOrThrow();
    expect(rr.state).toBe('answered');
  });

  it('INV-05 audience membership added after compile does not change the manifest', async () => {
    const f = await roomWithMaster(t.db, { extraMembers: 1 });
    const { runId } = await mention(f);
    await claimRun(t.db, runId);
    const before = await t.db
      .selectFrom('manifest')
      .select(['audience_principal_ids', 'digest'])
      .where('run_id', '=', runId)
      .executeTakeFirstOrThrow();
    const late = await roomWithMaster(t.db, { workspaceId: f.workspaceId });
    await t.db
      .insertInto('room_member')
      .values({
        workspace_id: f.workspaceId,
        room_id: f.roomId,
        principal_id: late.person.principalId,
        access: 'direct',
        added_by: f.person.principalId,
      })
      .execute();
    const after = await t.db
      .selectFrom('manifest')
      .select(['audience_principal_ids', 'digest'])
      .where('run_id', '=', runId)
      .executeTakeFirstOrThrow();
    expect(after.audience_principal_ids).toEqual(before.audience_principal_ids);
    expect(after.audience_principal_ids).not.toContain(late.person.principalId);
    expect(after.digest.equals(before.digest)).toBe(true);
  });

  it('INV-05 a Backend private message never reaches the Checkout manifest', async () => {
    const checkout = await roomWithMaster(t.db);
    const backend = await roomWithMaster(t.db, {
      workspaceId: checkout.workspaceId,
      private: true,
      name: 'Backend',
    });
    await postMessageCommand(t.db, backend.person.actor, backend.roomId, {
      commandKey: key(),
      body: 'backend secret',
      addressedIds: [],
    });
    const { runId } = await mention(checkout);
    const claimed = await claimRun(t.db, runId);
    if (claimed.status !== 'claimed') throw new Error(claimed.status);
    expect(claimed.context).not.toContain('backend secret');
  });

  it('INV-06 a Home run’s manifest holds only Home sources, plus an about-room the owner can read', async () => {
    const f = await roomWithMaster(t.db);
    await postMessageCommand(t.db, f.person.actor, f.roomId, {
      commandKey: key(),
      body: 'checkout chatter',
      addressedIds: [],
    });
    const secret = await roomWithMaster(t.db, {
      workspaceId: f.workspaceId,
      private: true,
      name: 'Backend',
    });
    await postMessageCommand(t.db, secret.person.actor, secret.roomId, {
      commandKey: key(),
      body: 'backend secret',
      addressedIds: [],
    });
    const home = f.person.homeRoomId;
    const out = await postMessageCommand(t.db, f.person.actor, home, {
      commandKey: key(),
      body: 'what is going on?',
      addressedIds: [],
    });
    const run = await t.db
      .selectFrom('run')
      .select('id')
      .where('reply_request_id', '=', out.body.replyRequests[0]?.id ?? '')
      .executeTakeFirstOrThrow();
    const claimed = await claimRun(t.db, run.id);
    if (claimed.status !== 'claimed') throw new Error(claimed.status);
    expect(claimed.context).not.toContain('checkout chatter');
    expect(claimed.context).not.toContain('backend secret');
    expect(claimed.toolGrant.sort()).toEqual(['get', 'propose_decision', 'reply', 'save_draft']);
    // About a room the owner reads: its messages join. About a room they cannot read: the post is refused.
    const about = await postMessageCommand(t.db, f.person.actor, home, {
      commandKey: key(),
      body: 'and checkout?',
      addressedIds: [],
      aboutRoomId: f.roomId,
    });
    const run2 = await t.db
      .selectFrom('run')
      .select('id')
      .where('reply_request_id', '=', about.body.replyRequests[0]?.id ?? '')
      .executeTakeFirst();
    expect(run2).toBeUndefined(); // queued behind the first run of the same pair
    await endRun(t.db, { runId: run.id, outcome: 'failed', error: 'nonzero_exit' });
    const next = await t.db
      .selectFrom('run')
      .select('id')
      .where('reply_request_id', '=', about.body.replyRequests[0]?.id ?? '')
      .executeTakeFirstOrThrow();
    const c2 = await claimRun(t.db, next.id);
    if (c2.status !== 'claimed') throw new Error(c2.status);
    expect(c2.context).toContain('checkout chatter');
    await expect(
      postMessageCommand(t.db, f.person.actor, home, {
        commandKey: key(),
        body: 'x',
        addressedIds: [],
        aboutRoomId: secret.roomId,
      }),
    ).rejects.toMatchObject({ code: 'not_found' });
  });

  it('INV-05 a room-scope and a house-scope decision in one room: each is compiled only if its own predicate admits the whole audience', async () => {
    const f = await roomWithMaster(t.db);
    const insert = async (decisionKey: string, scope: 'room' | 'house', value: string) => {
      const d = await t.db
        .insertInto('decision')
        .values({
          workspace_id: f.workspaceId,
          room_id: f.roomId,
          key: decisionKey,
          release_scope: scope,
          head_rev_no: 1,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await t.db
        .insertInto('decision_revision')
        .values({
          decision_id: d.id,
          rev_no: 1,
          value,
          status: 'approved',
          proposed_by: f.person.principalId,
          decided_by: f.person.principalId,
        })
        .execute();
    };
    await insert('room-key', 'room', 'ROOM-VALUE');
    await insert('house-key', 'house', 'HOUSE-VALUE');
    // The master is in the audience (it is the run's agent) but is no member of the room; it holds a
    // House grant. The house-scope decision admits it through the grant; the room-scope one must not.
    await t.db
      .deleteFrom('room_member')
      .where('principal_id', '=', f.masterAgentId)
      .where('room_id', '=', f.roomId)
      .execute();
    await t.db
      .insertInto('house_grant')
      .values({
        workspace_id: f.workspaceId,
        house_id: f.houseId,
        principal_id: f.masterAgentId,
        level: 'explicit',
      })
      .execute();
    const { runId } = await mention(f);
    const claimed = await claimRun(t.db, runId);
    if (claimed.status !== 'claimed') throw new Error(claimed.status);
    expect(claimed.context).toContain('HOUSE-VALUE');
    expect(claimed.context).not.toContain('ROOM-VALUE');
  });
});
