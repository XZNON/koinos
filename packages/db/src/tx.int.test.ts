import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enqueue } from './jobs.js';
import { createTestDb, type TestDb } from './testing/index.js';
import { withTx } from './tx.js';
import { insertMember } from '../test/helpers.js';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

describe('withTx', () => {
  it('INV-23 withTx rolls back the state update, event and job when the callback throws after the update', async () => {
    const m = await insertMember(t.db);
    await expect(
      withTx(t.db, async (tx) => {
        await tx
          .updateTable('room')
          .set({ last_seq: sql`last_seq + 1` })
          .where('id', '=', m.roomId)
          .execute();
        await tx
          .insertInto('event')
          .values({
            workspace_id: m.workspaceId,
            room_id: m.roomId,
            seq: 1,
            kind: 'message.created',
            subject_kind: 'message',
            subject_id: m.principalId,
            actor_principal_id: m.principalId,
            real_principal_id: m.principalId,
          })
          .execute();
        await enqueue(tx, { lane: 'worker', kind: 'noop', dedupeKey: 'inv23' });
        throw new Error('injected failure');
      }),
    ).rejects.toThrow('injected failure');

    const room = await t.db
      .selectFrom('room')
      .select('last_seq')
      .where('id', '=', m.roomId)
      .executeTakeFirstOrThrow();
    expect(Number(room.last_seq)).toBe(0);
    const events = await t.db
      .selectFrom('event')
      .select('id')
      .where('room_id', '=', m.roomId)
      .execute();
    expect(events).toHaveLength(0);
    const jobs = await t.db
      .selectFrom('job')
      .select('id')
      .where('dedupe_key', '=', 'inv23')
      .execute();
    expect(jobs).toHaveLength(0);
  });

  it('commits all writes together when the callback resolves', async () => {
    const m = await insertMember(t.db);
    const result = await withTx(t.db, async (tx) => {
      await tx
        .updateTable('room')
        .set({ last_seq: sql`last_seq + 1` })
        .where('id', '=', m.roomId)
        .execute();
      return enqueue(tx, { lane: 'worker', kind: 'noop', dedupeKey: 'commit' });
    });
    expect(result.created).toBe(true);
    const room = await t.db
      .selectFrom('room')
      .select('last_seq')
      .where('id', '=', m.roomId)
      .executeTakeFirstOrThrow();
    expect(Number(room.last_seq)).toBe(1);
  });
});
