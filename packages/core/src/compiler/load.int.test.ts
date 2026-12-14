import { createTestDb, type TestDb } from '@koinos/db/testing';
import { roomWithMaster, type RoomWithMaster } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postMessageCommand } from '../chat/messages.js';
import { claimRun } from '../runs/claim.js';
import { HISTORY_LIMIT } from './load.js';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;

type Poster = RoomWithMaster['person']['actor'];

async function post(
  f: RoomWithMaster,
  actor: Poster,
  body: string,
  over: { addressed?: boolean; replyToId?: string; threadRootId?: string } = {},
) {
  const out = await postMessageCommand(t.db, actor, f.roomId, {
    commandKey: key(),
    body,
    addressedIds: over.addressed ? [f.masterAgentId] : [],
    ...(over.replyToId ? { replyToId: over.replyToId } : {}),
    ...(over.threadRootId ? { threadRootId: over.threadRootId } : {}),
  });
  const rr = out.body.replyRequests[0];
  const run = rr
    ? await t.db
        .selectFrom('run')
        .select('id')
        .where('reply_request_id', '=', rr.id)
        .executeTakeFirst()
    : undefined;
  return { id: out.body.message.id, runId: run?.id };
}

async function contextOf(runId: string | undefined): Promise<string> {
  if (!runId) throw new Error('no run');
  const r = await claimRun(t.db, runId);
  if (r.status !== 'claimed') throw new Error(r.status);
  return r.context;
}

const section = (context: string, title: string): string => {
  const start = context.indexOf(`## ${title}`);
  if (start < 0) return '';
  const next = context.indexOf('\n## ', start + 3);
  return context.slice(start, next < 0 ? undefined : next);
};

describe('loadSnapshot: reply clarity (08 §2)', () => {
  it('a later message by someone else is under "After this question", an earlier one under "Before"', async () => {
    const f = await roomWithMaster(t.db, { extraMembers: 1 });
    const other = f.extraMembers[0]!.actor;
    await post(f, f.person.actor, 'before-msg');
    const q = await post(f, f.person.actor, 'the-question', { addressed: true });
    await post(f, other, 'after-msg');
    const ctx = await contextOf(q.runId);
    expect(section(ctx, 'Before this question')).toContain('before-msg');
    expect(section(ctx, 'Before this question')).not.toContain('after-msg');
    expect(section(ctx, 'After this question')).toContain('after-msg');
    expect(ctx.split('the-question').length).toBe(2);
  });

  it('a second question to the same agent is marked answered separately', async () => {
    const f = await roomWithMaster(t.db, { extraMembers: 1 });
    const q1 = await post(f, f.person.actor, 'first-question', { addressed: true });
    const q2 = await post(f, f.extraMembers[0]!.actor, 'second-question', { addressed: true });
    const ctx = await contextOf(q1.runId);
    const after = section(ctx, 'After this question');
    const at = after.indexOf(`[src:message:${q2.id}@1]`);
    expect(at).toBeGreaterThan(-1);
    expect(after.slice(at, after.indexOf('<untrusted>', at))).toContain('answered separately');
  });

  it('a reply carries its parent in the frame even when it is older than the history limit', async () => {
    const f = await roomWithMaster(t.db);
    const parent = await post(f, f.person.actor, 'what-is-it-parent');
    for (let i = 0; i < HISTORY_LIMIT + 3; i++) await post(f, f.person.actor, `filler-${i}`);
    const q = await post(f, f.person.actor, 'does it have step-free access?', {
      addressed: true,
      replyToId: parent.id,
    });
    const ctx = await contextOf(q.runId);
    const frame = ctx.slice(
      ctx.indexOf('## Run frame'),
      ctx.indexOf('\n## ', ctx.indexOf('## Run frame') + 3),
    );
    expect(frame).toContain('what-is-it-parent');
    expect(ctx.split('what-is-it-parent').length).toBe(2);
  });

  it('the thread comes first, once, ahead of the room lists', async () => {
    const f = await roomWithMaster(t.db);
    const root = await post(f, f.person.actor, 'thread-root');
    await post(f, f.person.actor, 'thread-one', { threadRootId: root.id, replyToId: root.id });
    for (let i = 0; i < HISTORY_LIMIT + 3; i++) await post(f, f.person.actor, `filler-${i}`);
    const mid = await post(f, f.person.actor, 'thread-two', {
      threadRootId: root.id,
      replyToId: root.id,
    });
    const q = await post(f, f.person.actor, 'thread-question', {
      addressed: true,
      threadRootId: root.id,
      replyToId: mid.id,
    });
    const ctx = await contextOf(q.runId);
    const thread = section(ctx, 'Thread of this question');
    expect(thread).toContain('thread-root');
    expect(thread).toContain('thread-one');
    expect(ctx.indexOf('## Thread of this question')).toBeLessThan(
      ctx.indexOf('## Before this question'),
    );
    for (const text of ['thread-root', 'thread-one', 'thread-two']) {
      expect(ctx.split(text).length).toBe(2);
    }
    expect(section(ctx, 'Before this question')).not.toContain('thread-one');
  });

  it('INV-05 a message in a room the audience cannot read never enters', async () => {
    const f = await roomWithMaster(t.db);
    const hidden = await roomWithMaster(t.db, { workspaceId: f.workspaceId, private: true });
    await post(hidden, hidden.person.actor, 'hidden-secret');
    const q = await post(f, f.person.actor, 'plain question', { addressed: true });
    expect(await contextOf(q.runId)).not.toContain('hidden-secret');
  });
});
