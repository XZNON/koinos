import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from '../src/testing/index.js';
import { insertHome, insertMember, insertPrincipal, insertWorkspace, pgError } from './helpers.js';

const FK = '23503';
const UNIQUE = '23505';
const CHECK = '23514';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

/** A task owned by `ownerId` in `roomId`; the minimum columns of 04. */
async function insertTask(
  workspaceId: string,
  roomId: string,
  ownerId: string,
  extra: {
    kind?: 'work' | 'ask';
    assigneeId?: string;
    askCount?: number;
    askedFromTaskId?: string | null;
  } = {},
): Promise<string> {
  const row = await t.db
    .insertInto('task')
    .values({
      workspace_id: workspaceId,
      room_id: roomId,
      requested_in_room_id: roomId,
      output_room_id: roomId,
      kind: extra.kind ?? 'work',
      title: 't',
      brief: 'b',
      expected_result: 'r',
      created_by: ownerId,
      owner_principal_id: ownerId,
      assignee_principal_id: extra.assigneeId ?? null,
      ask_count: extra.askCount ?? 0,
      asked_from_task_id: extra.askedFromTaskId ?? null,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

describe('workspace isolation (composite foreign keys)', () => {
  it("INV-02 a room_member referencing another workspace's principal violates the composite FK", async () => {
    const a = await insertMember(t.db);
    const b = await insertMember(t.db);
    await expect(
      t.db
        .insertInto('room_member')
        .values({
          workspace_id: a.workspaceId,
          room_id: a.roomId,
          principal_id: b.principalId,
          access: 'direct',
          added_by: a.principalId,
        })
        .execute(),
    ).rejects.toMatchObject(pgError(FK));
    // Control: the same row with a principal of the room's own workspace is accepted.
    const other = await insertPrincipal(t.db, a.workspaceId);
    await t.db
      .insertInto('room_member')
      .values({
        workspace_id: a.workspaceId,
        room_id: a.roomId,
        principal_id: other,
        access: 'direct',
        added_by: a.principalId,
      })
      .execute();
  });

  it('INV-02 message and event rows cannot reference a room of another workspace', async () => {
    const a = await insertMember(t.db);
    const b = await insertMember(t.db);
    await expect(
      t.db
        .insertInto('message')
        .values({
          workspace_id: a.workspaceId,
          room_id: b.roomId,
          seq: 1,
          author_principal_id: a.principalId,
          real_principal_id: a.principalId,
          body: 'x',
        })
        .execute(),
    ).rejects.toMatchObject(pgError(FK));
    await expect(
      t.db
        .insertInto('event')
        .values({
          workspace_id: a.workspaceId,
          room_id: b.roomId,
          seq: 1,
          kind: 'message.created',
          subject_kind: 'message',
          subject_id: a.principalId,
          actor_principal_id: a.principalId,
          real_principal_id: a.principalId,
        })
        .execute(),
    ).rejects.toMatchObject(pgError(FK));
  });
});

describe('demo mode guard', () => {
  it('INV-29 inserting a simulated principal in a non-demo workspace violates the demo_guard FK', async () => {
    const plain = await insertWorkspace(t.db);
    await expect(insertPrincipal(t.db, plain, { simulated: true })).rejects.toMatchObject(
      pgError(FK),
    );
    const demo = await insertWorkspace(t.db, { demoMode: true });
    await expect(insertPrincipal(t.db, demo, { simulated: true })).resolves.toBeTruthy();
  });
});

describe('tasks and attempts', () => {
  it('INV-19 a second live attempt for one task violates attempt_one_live_uq', async () => {
    const m = await insertMember(t.db);
    const taskId = await insertTask(m.workspaceId, m.roomId, m.principalId);
    const attempt = (attemptNo: number) =>
      t.db
        .insertInto('attempt')
        .values({
          task_id: taskId,
          attempt_no: attemptNo,
          workspace_id: m.workspaceId,
          executor_principal_id: m.principalId,
          executor_kind: 'internal',
        })
        .execute();
    await attempt(1);
    await expect(attempt(2)).rejects.toMatchObject(pgError(UNIQUE, 'attempt_one_live_uq'));
    await t.db
      .updateTable('attempt')
      .set({ state: 'ended', outcome: 'failed', ended_at: sql`now()` })
      .where('task_id', '=', taskId)
      .execute();
    await attempt(2);
  });

  it('INV-08 a second open ask for the same pair violates task_one_open_ask_per_pair_uq; ask_count 4 violates the CHECK', async () => {
    const m = await insertMember(t.db);
    const agent = await insertPrincipal(t.db, m.workspaceId, { kind: 'agent' });
    const asker = await insertPrincipal(t.db, m.workspaceId, { kind: 'agent' });
    // The pair is (created_by, assignee_principal_id); created_by is the owner here.
    const from = await insertTask(m.workspaceId, m.roomId, m.principalId);
    const ask = (assigneeId: string) =>
      insertTask(m.workspaceId, m.roomId, m.principalId, {
        kind: 'ask',
        assigneeId,
        askedFromTaskId: from,
      });
    await ask(agent);
    await expect(ask(agent)).rejects.toMatchObject(
      pgError(UNIQUE, 'task_one_open_ask_per_pair_uq'),
    );
    // A different pair is fine.
    await ask(asker);
    await expect(
      insertTask(m.workspaceId, m.roomId, m.principalId, { askCount: 4 }),
    ).rejects.toMatchObject(pgError(CHECK));
    // S10b: an ask has exactly one asker link, and no other kind has one.
    await expect(
      insertTask(m.workspaceId, m.roomId, m.principalId, { kind: 'ask' }),
    ).rejects.toMatchObject(pgError(CHECK, 'task_ask_link_ck'));
    await expect(
      insertTask(m.workspaceId, m.roomId, m.principalId, { askedFromTaskId: from }),
    ).rejects.toMatchObject(pgError(CHECK, 'task_ask_link_ck'));
  });
});

describe('notifications', () => {
  it('INV-26 a P0 notification cannot become expired', async () => {
    const m = await insertMember(t.db);
    const base = {
      workspace_id: m.workspaceId,
      principal_id: m.principalId,
      kind: 'x',
      subject_kind: 'task',
      subject_id: m.roomId,
    };
    await expect(
      t.db
        .insertInto('notification')
        .values({ ...base, priority: 0, dedupe_key: 'a', state: 'expired' })
        .execute(),
    ).rejects.toMatchObject(pgError(CHECK));
    // P1 may expire; a P0 may be seen.
    await t.db
      .insertInto('notification')
      .values({ ...base, priority: 1, dedupe_key: 'b', state: 'expired' })
      .execute();
    await t.db
      .insertInto('notification')
      .values({ ...base, priority: 0, dedupe_key: 'c', state: 'seen' })
      .execute();
  });
});

describe('holds', () => {
  it('INV-14 a backup_clear or stale_override hold with a blank reason violates the CHECK', async () => {
    const m = await insertMember(t.db);
    const artifact = await t.db
      .insertInto('artifact')
      .values({ workspace_id: m.workspaceId, room_id: m.roomId, title: 'a' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const revision = await t.db
      .insertInto('artifact_revision')
      .values({
        artifact_id: artifact.id,
        rev_no: 1,
        body: 'b',
        author_principal_id: m.principalId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const action = await t.db
      .insertInto('action')
      .values({
        workspace_id: m.workspaceId,
        room_id: m.roomId,
        artifact_id: artifact.id,
        artifact_revision_id: revision.id,
        connector: 'jira',
        operation: 'comment.create',
        target: JSON.stringify({ cloudId: 'c', issueKey: 'K-1' }),
        audience: JSON.stringify({ issue: true }),
        created_by: m.principalId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const hold = (clearMode: 'backup_clear' | 'mark_ready', reason: string | null) =>
      t.db
        .insertInto('hold')
        .values({
          workspace_id: m.workspaceId,
          action_id: action.id,
          kind: 'editorial',
          reason: 'r',
          placed_by: m.principalId,
          state: 'cleared',
          clear_mode: clearMode,
          cleared_by: m.principalId,
          clear_reason: reason,
        })
        .execute();
    await expect(hold('backup_clear', '   ')).rejects.toMatchObject(pgError(CHECK));
    await expect(hold('backup_clear', null)).rejects.toMatchObject(pgError(CHECK));
    await hold('backup_clear', 'covering for the editor');
    await hold('mark_ready', null);
  });
});

describe('runs', () => {
  it('INV-30 a completed run without token_revoked_at violates the CHECK', async () => {
    const m = await insertMember(t.db);
    const agentId = await insertPrincipal(t.db, m.workspaceId, { kind: 'agent' });
    const def = await t.db
      .insertInto('agent_definition')
      .values({
        workspace_id: m.workspaceId,
        principal_id: agentId,
        version: 1,
        kind: 'specialist',
        template_key: 'worker',
        scope: 'room',
        room_id: m.roomId,
        model_route: 'default',
        tool_grant: [],
        system_prompt: 'p',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const message = await t.db
      .insertInto('message')
      .values({
        workspace_id: m.workspaceId,
        room_id: m.roomId,
        seq: 1,
        author_principal_id: m.principalId,
        real_principal_id: m.principalId,
        body: 'hi',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const reply = await t.db
      .insertInto('reply_request')
      .values({
        workspace_id: m.workspaceId,
        room_id: m.roomId,
        message_id: message.id,
        agent_principal_id: agentId,
        requested_by: m.principalId,
        read_only: false,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const run = (revokedAt: Date | null) =>
      t.db
        .insertInto('run')
        .values({
          workspace_id: m.workspaceId,
          room_id: m.roomId,
          agent_principal_id: agentId,
          agent_definition_id: def.id,
          reply_request_id: reply.id,
          acting_for_principal_id: m.principalId,
          audience_room_id: m.roomId,
          budget_microusd: '500000',
          state: 'completed',
          token_hash: Buffer.from('a'.repeat(32)),
          control_generation: 0,
          token_revoked_at: revokedAt,
        })
        .execute();
    await expect(run(null)).rejects.toMatchObject(pgError(CHECK));
    await run(new Date());
  });
});

describe('identifiers', () => {
  it('uuidv7() defaults work and sort by creation time', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      ids.push(await insertWorkspace(t.db));
      await new Promise((r) => setTimeout(r, 3));
    }
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/);
    expect([...ids].sort()).toEqual(ids);
    const home = await insertHome(
      t.db,
      ids[0] as string,
      await insertPrincipal(t.db, ids[0] as string),
    );
    expect(home).toMatch(/-7[0-9a-f]{3}-/);
  });
});
