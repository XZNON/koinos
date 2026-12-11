import { requestAttemptStop } from '@koinos/core';
import { enqueue, withTx } from '@koinos/db';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { taskRoom, type TaskRoom } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { runOnce } from '../src/loop.js';

const hb = path.join(os.tmpdir(), 'koinos-hb-revoke');
let t: TestDb;
let r: TaskRoom;
beforeAll(async () => {
  t = await createTestDb();
  r = await taskRoom(t.db);
});
afterAll(async () => {
  await t.destroy();
});

/** A running attempt with one live run; a stop skips the run while another transaction holds it. */
async function stoppedWhileHeld(): Promise<{ taskId: string; runId: string }> {
  const def = await t.db
    .selectFrom('agent_definition')
    .select('id')
    .where('principal_id', '=', r.masterAgentId)
    .executeTakeFirstOrThrow();
  const task = await t.db
    .insertInto('task')
    .values({
      workspace_id: r.workspaceId,
      room_id: r.roomId,
      requested_in_room_id: r.roomId,
      output_room_id: r.roomId,
      kind: 'work',
      title: 'T',
      brief: 'b',
      expected_result: 'e',
      created_by: r.person.principalId,
      owner_principal_id: r.person.principalId,
      status: 'active',
      current_attempt_no: 1,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await t.db
    .insertInto('attempt')
    .values({
      task_id: task.id,
      attempt_no: 1,
      workspace_id: r.workspaceId,
      executor_principal_id: r.masterAgentId,
      executor_kind: 'internal',
      state: 'running',
    })
    .execute();
  const run = await t.db
    .insertInto('run')
    .values({
      workspace_id: r.workspaceId,
      room_id: r.roomId,
      agent_principal_id: r.masterAgentId,
      agent_definition_id: def.id,
      task_id: task.id,
      attempt_no: 1,
      acting_for_principal_id: r.person.principalId,
      audience_room_id: r.roomId,
      budget_microusd: '1000',
      state: 'running',
      token_hash: Buffer.from(crypto.randomUUID()),
      control_generation: 0,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  const who = { principalId: r.person.principalId, realPrincipalId: r.person.principalId };
  await withTx(t.db, async (tx) => {
    await tx.selectFrom('run').select('id').where('id', '=', run.id).forShare().execute();
    await withTx(t.db, (s) => requestAttemptStop(s, r.workspaceId, task.id, 1, who));
  });
  return { taskId: task.id, runId: run.id };
}

const revoked = async (runId: string): Promise<boolean> =>
  (
    await t.db
      .selectFrom('run')
      .select('token_revoked_at')
      .where('id', '=', runId)
      .executeTakeFirstOrThrow()
  ).token_revoked_at !== null;

const jobState = (id: string) =>
  t.db
    .selectFrom('job')
    .select(['state', 'last_error'])
    .where('id', '=', id)
    .executeTakeFirstOrThrow();

describe('worker: attempt.revoke_runs', () => {
  it('the job the stop enqueued revokes the held run through the worker loop', async () => {
    const a = await stoppedWhileHeld();
    expect(await revoked(a.runId)).toBe(false);
    const job = await t.db
      .selectFrom('job')
      .select('id')
      .where('dedupe_key', '=', `attempt.revoke_runs:${a.taskId}:1`)
      .executeTakeFirstOrThrow();
    expect(await runOnce({ db: t.db, heartbeatPath: hb })).toBe(1);
    expect((await jobState(job.id)).state).toBe('done');
    expect(await revoked(a.runId)).toBe(true);
  });

  it('a job without task_id or attempt_no fails loudly and is recorded', async () => {
    const bad = await enqueue(t.db, {
      lane: 'worker',
      kind: 'attempt.revoke_runs',
      payload: { taskId: 'x', attemptNo: 1 },
      maxAttempts: 1,
    });
    await runOnce({ db: t.db, heartbeatPath: hb });
    expect(await jobState(bad.id)).toEqual({
      state: 'dead',
      last_error: 'attempt.revoke_runs needs task_id and attempt_no',
    });
  });
});
