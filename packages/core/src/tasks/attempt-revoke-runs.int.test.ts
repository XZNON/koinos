import { withTx } from '@koinos/db';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { taskRoom, type TaskRoom } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { requestAttemptStop, revokeAttemptRuns } from './attempt-stop.js';

let t: TestDb;
let r: TaskRoom;
beforeAll(async () => {
  t = await createTestDb();
  r = await taskRoom(t.db);
});
afterAll(async () => {
  await t.destroy();
});

/** An active task whose first attempt is `running` with one live run holding a token. */
async function runningAttempt(): Promise<{ taskId: string; runId: string }> {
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
  return { taskId: task.id, runId: run.id };
}

const revokedAt = async (runId: string): Promise<Date | null> =>
  (
    await t.db
      .selectFrom('run')
      .select('token_revoked_at')
      .where('id', '=', runId)
      .executeTakeFirstOrThrow()
  ).token_revoked_at;

describe('INV-30: a stop revokes every live run of the attempt', () => {
  it('a run held FOR SHARE during the stop is revoked by attempt.revoke_runs; running it twice is a no-op', async () => {
    const a = await runningAttempt();
    const who = { principalId: r.person.principalId, realPrincipalId: r.person.principalId };
    // A send or save checks the run generation under FOR SHARE (`assertRunGeneration`).
    await withTx(t.db, async (tx) => {
      await tx.selectFrom('run').select('id').where('id', '=', a.runId).forShare().execute();
      // The stop runs on another connection and must neither wait for the holder nor leave the
      // token live for good.
      const stop = withTx(t.db, (s) => requestAttemptStop(s, r.workspaceId, a.taskId, 1, who));
      await stop;
    });
    expect(await revokedAt(a.runId)).toBeNull(); // the inline revoke skipped the held run
    const job = await t.db
      .selectFrom('job')
      .select(['kind', 'payload'])
      .where('dedupe_key', '=', `attempt.revoke_runs:${a.taskId}:1`)
      .executeTakeFirstOrThrow();
    expect(job.kind).toBe('attempt.revoke_runs');

    expect(await revokeAttemptRuns(t.db, a.taskId, 1)).toBe(1);
    const first = await revokedAt(a.runId);
    expect(first).not.toBeNull();
    expect(await revokeAttemptRuns(t.db, a.taskId, 1)).toBe(0);
    expect(await revokedAt(a.runId)).toEqual(first);
    const attempt = await t.db
      .selectFrom('attempt')
      .select('state')
      .where('task_id', '=', a.taskId)
      .executeTakeFirstOrThrow();
    expect(attempt.state).toBe('stopping');
  });

  it('an unheld live run is revoked inline and no job is needed', async () => {
    const a = await runningAttempt();
    const who = { principalId: r.person.principalId, realPrincipalId: r.person.principalId };
    await withTx(t.db, (s) => requestAttemptStop(s, r.workspaceId, a.taskId, 1, who));
    expect(await revokedAt(a.runId)).not.toBeNull();
    const jobs = await t.db
      .selectFrom('job')
      .select('id')
      .where('dedupe_key', '=', `attempt.revoke_runs:${a.taskId}:1`)
      .execute();
    expect(jobs).toEqual([]);
  });

  it('does nothing for an attempt that is not stopping', async () => {
    const a = await runningAttempt();
    expect(await revokeAttemptRuns(t.db, a.taskId, 1)).toBe(0);
    expect(await revokedAt(a.runId)).toBeNull();
  });
});
