import { createTestDb, type TestDb } from '@koinos/db/testing';
import { memberWithHome, roomWithMaster } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postMessageCommand } from '../chat/messages.js';
import { KoinosError } from '../errors.js';
import { claimRun } from './claim.js';
import { getProvenance } from './provenance.js';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    return err instanceof KoinosError ? err.code : 'other';
  }
  return 'none';
}

/** A claimed run whose reply (written by the agent) is the message to ask "Why?" about. */
async function answered() {
  const f = await roomWithMaster(t.db, { extraMembers: 1 });
  await postMessageCommand(t.db, f.person.actor, f.roomId, {
    commandKey: key(),
    body: 'context',
    addressedIds: [],
  });
  const out = await postMessageCommand(t.db, f.person.actor, f.roomId, {
    commandKey: key(),
    body: 'question',
    addressedIds: [f.masterAgentId],
  });
  const run = await t.db
    .selectFrom('run')
    .select('id')
    .where('reply_request_id', '=', out.body.replyRequests[0]?.id ?? '')
    .executeTakeFirstOrThrow();
  await claimRun(t.db, run.id);
  const reply = await t.db
    .insertInto('message')
    .values({
      workspace_id: f.workspaceId,
      room_id: f.roomId,
      seq: '9999',
      author_principal_id: f.masterAgentId,
      real_principal_id: f.masterAgentId,
      reply_to_id: out.body.message.id,
      body: 'answer',
      run_id: run.id,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return { f, replyId: reply.id, runId: run.id };
}

describe('getProvenance', () => {
  it('lists the manifest sources a member may read, with hiddenCount 0', async () => {
    const { f, replyId, runId } = await answered();
    const p = await getProvenance(t.db, f.person.actor, replyId);
    expect(p.runId).toBe(runId);
    expect(p.hiddenCount).toBe(0);
    expect(p.sources.map((s) => s.reason)).toEqual(['direction', 'frame', 'history']);
  });

  it('the viewer gets only the sources they may read, plus hiddenCount', async () => {
    const { f, replyId } = await answered();
    // Put a source in the manifest that lives in a room the viewer cannot read.
    const hidden = await roomWithMaster(t.db, { workspaceId: f.workspaceId, private: true });
    const m = await t.db
      .selectFrom('message')
      .select('id')
      .where('room_id', '=', f.roomId)
      .limit(1)
      .executeTakeFirstOrThrow();
    const secret = await t.db
      .insertInto('message')
      .values({
        workspace_id: f.workspaceId,
        room_id: hidden.roomId,
        seq: '1',
        author_principal_id: hidden.person.principalId,
        real_principal_id: hidden.person.principalId,
        body: 's',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const run = await t.db
      .selectFrom('message')
      .select('run_id')
      .where('id', '=', replyId)
      .executeTakeFirstOrThrow();
    const manifest = await t.db
      .selectFrom('manifest')
      .select('sources')
      .where('run_id', '=', run.run_id ?? '')
      .executeTakeFirstOrThrow();
    const sources = [
      ...(manifest.sources as unknown as object[]),
      { kind: 'message', id: secret.id, revision: 1, reason: 'history' },
    ];
    await t.db
      .updateTable('manifest')
      .set({ sources: JSON.stringify(sources) })
      .where('run_id', '=', run.run_id ?? '')
      .execute();
    const p = await getProvenance(t.db, f.person.actor, replyId);
    expect(p.hiddenCount).toBe(1);
    expect(p.sources.map((s) => s.id)).not.toContain(secret.id);
    expect(p.sources.map((s) => s.id)).toContain(m.id);
  });

  it('a readable task is named; an unreadable one only adds to hiddenCount (INV-04)', async () => {
    const { f, replyId } = await answered();
    const hidden = await roomWithMaster(t.db, { workspaceId: f.workspaceId, private: true });
    const mk = async (roomId: string, ownerId: string, title: string) =>
      (
        await t.db
          .insertInto('task')
          .values({
            workspace_id: f.workspaceId,
            room_id: roomId,
            requested_in_room_id: roomId,
            output_room_id: roomId,
            kind: 'work',
            title,
            brief: 'b',
            expected_result: 'e',
            created_by: ownerId,
            owner_principal_id: ownerId,
          } as never)
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    const open = await mk(f.roomId, f.person.principalId, 'Visible plan');
    const secret = await mk(hidden.roomId, hidden.person.principalId, 'Secret plan');
    const run = await t.db
      .selectFrom('message')
      .select('run_id')
      .where('id', '=', replyId)
      .executeTakeFirstOrThrow();
    const manifest = await t.db
      .selectFrom('manifest')
      .select('sources')
      .where('run_id', '=', run.run_id ?? '')
      .executeTakeFirstOrThrow();
    await t.db
      .updateTable('manifest')
      .set({
        sources: JSON.stringify([
          ...(manifest.sources as unknown as object[]),
          { kind: 'task', id: open, revision: 1, reason: 'room-tasks' },
          { kind: 'task', id: secret, revision: 1, reason: 'room-tasks' },
        ]),
      })
      .where('run_id', '=', run.run_id ?? '')
      .execute();
    const p = await getProvenance(t.db, f.person.actor, replyId);
    expect(p.hiddenCount).toBe(1);
    expect(p.sources.find((s) => s.id === open)).toMatchObject({
      kind: 'task',
      title: 'Visible plan',
      reason: 'room-tasks',
    });
    expect(JSON.stringify(p)).not.toContain('Secret plan');
    expect(p.sources.map((s) => s.id)).not.toContain(secret);
  });

  it('INV-02 workspace B’s message ID requested from workspace A → not_found', async () => {
    const { replyId } = await answered();
    const other = await memberWithHome(t.db);
    expect(await codeOf(getProvenance(t.db, other.actor, replyId))).toBe('not_found');
  });

  it('a non-member of the room → not_found; a message not written by a run → not_found', async () => {
    const { f, replyId } = await answered();
    const outsider = await memberWithHome(t.db, { workspaceId: f.workspaceId });
    expect(await codeOf(getProvenance(t.db, outsider.actor, replyId))).toBe('not_found');
    const plain = await t.db
      .selectFrom('message')
      .select('id')
      .where('run_id', 'is', null)
      .where('room_id', '=', f.roomId)
      .limit(1)
      .executeTakeFirstOrThrow();
    expect(await codeOf(getProvenance(t.db, f.person.actor, plain.id))).toBe('not_found');
  });
});
