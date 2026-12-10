import { createTestDb, type TestDb } from '@koinos/db/testing';
import { decisionRooms, memberWithHome, type MemberWithHome } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KoinosError } from '../errors.js';
import { readEvents } from '../feed/read.js';
import { listMessages, postMessageCommand } from './messages.js';

let t: TestDb;
let a: MemberWithHome;
let b: MemberWithHome;

beforeAll(async () => {
  t = await createTestDb();
  a = await memberWithHome(t.db);
  b = await memberWithHome(t.db);
});
afterAll(async () => {
  await t.destroy();
});

const body = (text: string, over: Record<string, unknown> = {}) => ({
  commandKey: crypto.randomUUID(),
  body: text,
  addressedIds: [] as string[],
  ...over,
});

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    return err instanceof KoinosError ? err.code : 'other';
  }
  return 'none';
}

describe('postMessage', () => {
  it('INV-02 postMessage with workspace B’s room ID from workspace A → not_found', async () => {
    expect(await codeOf(postMessageCommand(t.db, a.actor, b.homeRoomId, body('hi')))).toBe(
      'not_found',
    );
    const msgs = await t.db
      .selectFrom('message')
      .select('id')
      .where('room_id', '=', b.homeRoomId)
      .execute();
    expect(msgs).toHaveLength(0);
  });

  it('message.seq equals its message.created event seq, and the author is the actor', async () => {
    const out = await postMessageCommand(t.db, a.actor, a.homeRoomId, body('hello'));
    expect(out.status).toBe(201);
    // A Home message queues one reply request for the personal agent (R1).
    expect(out.body.replyRequests).toHaveLength(1);
    const message = out.body.message;
    expect(message.author.id).toBe(a.principalId);
    const page = await readEvents(t.db, { workspaceId: a.workspaceId, roomId: a.homeRoomId });
    const ev = page.items.find((e) => e.subjectId === message.id);
    expect(ev?.kind).toBe('message.created');
    expect(ev?.seq).toBe(message.seq);
    expect(page.lastSeq).toBe(message.seq + 1);
  });

  it('a replay with the same commandKey returns the same message and writes nothing new', async () => {
    const b1 = body('once');
    const first = await postMessageCommand(t.db, a.actor, a.homeRoomId, b1);
    const again = await postMessageCommand(t.db, a.actor, a.homeRoomId, b1);
    expect(again.replayed).toBe(true);
    expect(again.body.message.id).toBe(first.body.message.id);
    const rows = await t.db.selectFrom('message').select('id').where('body', '=', 'once').execute();
    expect(rows).toHaveLength(1);
  });

  it('4 addressed IDs → validation_failed, and one non-agent ID → validation_failed', async () => {
    const ids = [1, 2, 3, 4].map(() => crypto.randomUUID());
    expect(
      await codeOf(
        postMessageCommand(t.db, a.actor, a.homeRoomId, body('x', { addressedIds: ids })),
      ),
    ).toBe('validation_failed');
    expect(
      await codeOf(
        postMessageCommand(
          t.db,
          a.actor,
          a.homeRoomId,
          body('x', { addressedIds: [a.principalId] }),
        ),
      ),
    ).toBe('validation_failed');
  });

  it('listMessages pages backwards and is authorized', async () => {
    for (const n of ['p1', 'p2', 'p3']) {
      await postMessageCommand(t.db, a.actor, a.homeRoomId, body(n));
    }
    const all = await listMessages(t.db, a.actor, a.homeRoomId, { limit: 200 });
    const last = all[all.length - 1];
    expect(last?.body).toBe('p3');
    const older = await listMessages(t.db, a.actor, a.homeRoomId, {
      limit: 2,
      ...(last ? { before: last.seq } : {}),
    });
    expect(older.map((m) => m.body)).toEqual(['p1', 'p2']);
    expect(await codeOf(listMessages(t.db, a.actor, b.homeRoomId))).toBe('not_found');
  });
});

describe('postMessageCommand authorization order (06 pipeline: check before receipt)', () => {
  it('a replay after the member row is deleted → not_found', async () => {
    const m = await memberWithHome(t.db);
    const b1 = body('before removal');
    await postMessageCommand(t.db, m.actor, m.homeRoomId, b1);
    await t.db.deleteFrom('room_member').where('room_id', '=', m.homeRoomId).execute();
    expect(await codeOf(postMessageCommand(t.db, m.actor, m.homeRoomId, b1))).toBe('not_found');
  });

  it('a non-member reusing a key with another body gets not_found, not idempotency_mismatch', async () => {
    const m = await memberWithHome(t.db);
    const outsider = await memberWithHome(t.db, { workspaceId: m.workspaceId });
    const key = crypto.randomUUID();
    await t.db
      .insertInto('command_receipt')
      .values({
        principal_id: outsider.principalId,
        command_key: key,
        fingerprint: Buffer.alloc(32),
        result: JSON.stringify({ status: 201, body: {} }),
      })
      .execute();
    const attempt = postMessageCommand(t.db, outsider.actor, m.homeRoomId, {
      ...body('x'),
      commandKey: key,
    });
    expect(await codeOf(attempt)).toBe('not_found');
  });
});

describe('viewerCan.recordDecision (S12b)', () => {
  it('is true for the author and a decision_authority, false for other members', async () => {
    const r = await decisionRooms(t.db);
    const posted = await postMessageCommand(
      t.db,
      r.proposer.actor,
      r.backendId,
      body('We decided retries back off 30 s'),
    );
    expect(posted.body.message.viewerCan.recordDecision).toBe(true);
    const as = async (who: MemberWithHome, id: string) =>
      (await listMessages(t.db, who.actor, r.backendId)).find((m) => m.id === id)?.viewerCan
        .recordDecision;
    const id = posted.body.message.id;
    expect(await as(r.proposer, id)).toBe(true);
    expect(await as(r.authority, id)).toBe(true);
    expect(await as(r.disclosureOwner, id)).toBe(false);
    // A plain member cannot record the authority's message.
    const mine = await postMessageCommand(t.db, r.authority.actor, r.backendId, body('Plan: x'));
    expect(await as(r.proposer, mine.body.message.id)).toBe(false);
  });
});
