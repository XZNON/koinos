import { createTestDb, type TestDb } from '@koinos/db/testing';
import { taskRoom, type TaskRoom } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postMessageCommand } from '../chat/messages.js';
import { claimRun } from './claim.js';
import { markRunReady } from './ready.js';
import { stopRunCommand } from './stop.js';

let t: TestDb;
let r: TaskRoom;
beforeAll(async () => {
  t = await createTestDb();
  r = await taskRoom(t.db);
});
afterAll(async () => {
  await t.destroy();
});

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;

/** A mention of the master by the assignee (the requester); the controller is `r.person`. */
async function mention() {
  const out = await postMessageCommand(t.db, r.assignee.actor, r.roomId, {
    commandKey: key(),
    body: 'help me',
    addressedIds: [r.masterAgentId],
  });
  const request = out.body.replyRequests[0];
  const run = await t.db
    .selectFrom('run')
    .select('id')
    .where('reply_request_id', '=', request?.id ?? '')
    .executeTakeFirstOrThrow();
  return { requestId: request?.id ?? '', runId: run.id };
}

const runRow = (id: string) =>
  t.db.selectFrom('run').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
const requestState = async (id: string) =>
  (
    await t.db
      .selectFrom('reply_request')
      .select('state')
      .where('id', '=', id)
      .executeTakeFirstOrThrow()
  ).state;
const stop = (runId: string, actor = r.person.actor) =>
  stopRunCommand(t.db, actor, runId, { commandKey: key() });

describe('06 POST /runs/:id/stop on a reply run', () => {
  it('the requester stops a queued run: failed(superseded) at once, request failed', async () => {
    const { runId, requestId } = await mention();
    const out = await stop(runId, r.assignee.actor);
    expect(out.status).toBe(202);
    expect(out.body).toMatchObject({ state: 'failed', error: 'superseded' });
    expect(await runRow(runId)).toMatchObject({ state: 'failed', error: 'superseded' });
    expect(await requestState(requestId)).toBe('failed');
  });

  it('a live run: the room controller revokes its token now; the run stays live for the supervisor', async () => {
    const { runId } = await mention();
    const claimed = await claimRun(t.db, runId);
    if (claimed.status !== 'claimed') throw new Error(claimed.status);
    await markRunReady(t.db, runId);
    const out = await stop(runId);
    expect(out.status).toBe(202);
    const row = await runRow(runId);
    expect(row.token_revoked_at).not.toBeNull();
    expect(row.state).toBe('running');
  });

  it('a member who is neither requester nor controller gets 403; a stranger gets 404', async () => {
    // One live run per (room, agent): close the earlier tests' runs and requests first.
    await t.db
      .updateTable('run')
      .set({ state: 'completed', token_revoked_at: new Date(), ended_at: new Date() })
      .where('agent_principal_id', '=', r.masterAgentId)
      .where('state', 'in', ['queued', 'starting', 'running'])
      .execute();
    await t.db
      .updateTable('reply_request')
      .set({ state: 'answered' })
      .where('agent_principal_id', '=', r.masterAgentId)
      .where('state', 'in', ['queued', 'running'])
      .execute();
    const { runId } = await mention();
    await expect(stop(runId, r.reviewer.actor)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(stop(runId, r.stranger.actor)).rejects.toMatchObject({ code: 'not_found' });
    expect((await runRow(runId)).state).toBe('queued');
  });
});
