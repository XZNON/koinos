import { withTx } from '@koinos/db';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { roomWithMaster } from '@koinos/testkit';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postMessageCommand } from '../chat/messages.js';
import { claimRun } from './claim.js';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;

/** Throws when no backend of this database waits on a lock within the timeout. */
async function waitBlocked(timeoutMs = 5000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const r = await sql<{ n: string }>`
      SELECT count(*)::text AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`.execute(t.db);
    if (Number(r.rows[0]?.n ?? 0) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('nothing is blocked on a lock');
}

describe('INV-10 and INV-22: a lease accept racing a run claim (Q3)', () => {
  it('a claim that starts while the accept holds the room waits, then claims read-only', async () => {
    const f = await roomWithMaster(t.db, { extraMembers: 1 });
    const holder = f.extraMembers[0]!;
    const out = await postMessageCommand(t.db, f.person.actor, f.roomId, {
      commandKey: key(),
      body: 'queued before the lease',
      addressedIds: [f.masterAgentId],
    });
    const run = await t.db
      .selectFrom('run')
      .select('id')
      .where('reply_request_id', '=', out.body.replyRequests[0]?.id ?? '')
      .executeTakeFirstOrThrow();
    let claim: ReturnType<typeof claimRun> | undefined;
    // Transaction A is the lease accept: it holds the room and changes the controller.
    await withTx(t.db, async (tx) => {
      await tx.selectFrom('room').select('id').where('id', '=', f.roomId).forUpdate().execute();
      await tx
        .updateTable('room')
        .set((eb) => ({
          controller_principal_id: holder.principalId,
          control_generation: eb('control_generation', '+', 1),
        }))
        .where('id', '=', f.roomId)
        .execute();
      claim = claimRun(t.db, run.id);
      await waitBlocked();
    });
    const claimed = await claim;
    expect(claimed?.status).toBe('claimed');
    const stored = await t.db
      .selectFrom('run')
      .select(['read_only', 'tool_grant', 'control_generation'])
      .where('id', '=', run.id)
      .executeTakeFirstOrThrow();
    expect(stored.read_only).toBe(true);
    expect(stored.tool_grant).not.toContain('save_draft');
    expect(stored.control_generation).toBeNull();
  });
});
