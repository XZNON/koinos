import { int8ToNumber, withTx } from '@koinos/db';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { memberWithHome, type MemberWithHome } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runCommand } from '../commands/receipts.js';
import { appendEvent } from './append.js';
import { readEvents } from './read.js';

let t: TestDb;
let m: MemberWithHome;

beforeAll(async () => {
  t = await createTestDb();
  m = await memberWithHome(t.db);
});
afterAll(async () => {
  await t.destroy();
});

const input = (n: number) => ({
  workspaceId: m.workspaceId,
  roomId: m.homeRoomId,
  kind: 'message.created' as const,
  subjectKind: 'message' as const,
  subjectId: crypto.randomUUID(),
  actorPrincipalId: m.principalId,
  realPrincipalId: m.principalId,
  payload: { n },
});

async function lastSeq(): Promise<number> {
  const r = await t.db
    .selectFrom('room')
    .select('last_seq')
    .where('id', '=', m.homeRoomId)
    .executeTakeFirstOrThrow();
  return int8ToNumber(r.last_seq);
}

describe('appendEvent', () => {
  it('INV-23 20 concurrent writers in one room produce gap-free seq matching commit order', async () => {
    const before = await lastSeq();
    // Commit order is checked in the database: when a writer has its seq, every lower seq of this
    // run must already be committed and visible to it, because the room lock is held to commit.
    // Client promise resolution order is not commit order, so it is not compared.
    const missing: number[] = [];
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        withTx(t.db, async (tx) => {
          const e = await appendEvent(tx, input(i));
          const seq = int8ToNumber(e.seq);
          const visible = await tx
            .selectFrom('event')
            .select((eb) => eb.fn.countAll<string>().as('n'))
            .where('room_id', '=', m.homeRoomId)
            .where('seq', '>', String(before))
            .where('seq', '<', String(seq))
            .executeTakeFirstOrThrow();
          if (Number(visible.n) !== seq - before - 1) missing.push(seq);
        }),
      ),
    );
    const rows = await t.db
      .selectFrom('event')
      .select(['seq', 'created_at'])
      .where('room_id', '=', m.homeRoomId)
      .where('seq', '>', String(before))
      .orderBy('seq')
      .execute();
    expect(rows.map((r) => int8ToNumber(r.seq))).toEqual(
      Array.from({ length: 20 }, (_, i) => before + i + 1),
    );
    expect(await lastSeq()).toBe(before + 20);
    // Commit order equals seq order: the room row lock serializes writers until commit.
    expect(missing).toEqual([]);
  });

  it('INV-23 a failure injected after the message insert leaves no message, event or receipt and last_seq unchanged', async () => {
    const before = await lastSeq();
    const messageId = crypto.randomUUID();
    await expect(
      runCommand(
        t.db,
        {
          principalId: m.principalId,
          commandKey: crypto.randomUUID(),
          routeId: 'test',
          authorize: () => Promise.resolve(),
        },
        async (tx) => {
          const e = await appendEvent(tx, { ...input(0), subjectId: messageId });
          await tx
            .insertInto('message')
            .values({
              id: messageId,
              workspace_id: m.workspaceId,
              room_id: m.homeRoomId,
              seq: e.seq,
              author_principal_id: m.principalId,
              real_principal_id: m.principalId,
              body: 'x',
            })
            .execute();
          throw new Error('injected failure');
        },
      ),
    ).rejects.toThrow('injected failure');
    expect(await lastSeq()).toBe(before);
    const msg = await t.db.selectFrom('message').select('id').where('id', '=', messageId).execute();
    const ev = await t.db
      .selectFrom('event')
      .select('id')
      .where('subject_id', '=', messageId)
      .execute();
    const rc = await t.db
      .selectFrom('command_receipt')
      .select('command_key')
      .where('principal_id', '=', m.principalId)
      .execute();
    expect([msg.length, ev.length, rc.length]).toEqual([0, 0, 0]);
  });

  it('reads pages with after, limit, kind, lastSeq and hasMore', async () => {
    const page = await readEvents(t.db, {
      workspaceId: m.workspaceId,
      roomId: m.homeRoomId,
      after: 0,
      limit: 5,
    });
    expect(page.items).toHaveLength(5);
    expect(page.items[0]?.seq).toBe(1);
    expect(page.hasMore).toBe(true);
    expect(page.lastSeq).toBe(await lastSeq());
    const tail = await readEvents(t.db, {
      workspaceId: m.workspaceId,
      roomId: m.homeRoomId,
      after: page.lastSeq,
    });
    expect(tail).toMatchObject({ items: [], hasMore: false });
    const none = await readEvents(t.db, {
      workspaceId: m.workspaceId,
      roomId: m.homeRoomId,
      kind: 'task.status_changed',
    });
    expect(none.items).toHaveLength(0);
  });
});
