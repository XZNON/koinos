import type { JudgmentEvaluatePayload, SystemOneRequest } from '@koinos/contracts';
import { withTx } from '@koinos/db';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { decisionRooms, type DecisionRooms } from '@koinos/testkit';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postMessageCommand } from '../chat/messages.js';
import { approveRevisionCommand, proposeDecisionCommand } from '../decisions/index.js';
import { appendEvent } from '../feed/append.js';
import { enqueueJudgmentForEvent } from '../feed/judgment-trigger.js';
import { createArtifactCommand } from '../sends/artifacts.js';
import { createTaskCommand } from '../tasks/commands.js';
import { dismissJudgmentCommand } from './dismiss.js';
import { evaluateJudgment, testHooks } from './evaluate.js';
import type { SystemOneClient, SystemOneResult } from './ports.js';

let t: TestDb;
let r: DecisionRooms;
let n = 0;
const key = (): string => `01900000-0000-7000-8000-${(++n).toString(16).padStart(12, '0')}`;

const RETRY_VALUE = 'Retries back off 30 seconds, max 3 attempts';
const RETRY_TEXT = 'We will retry immediately every second with no backoff, forever.';

/** A scripted System One: answers each question through `script`, records every request. */
class FakeClient implements SystemOneClient {
  calls: SystemOneRequest[] = [];
  constructor(
    private script: (q: SystemOneRequest['questions'][number]) => {
      label: string | null;
      p: number | null;
    } | null = () => ({ label: 'conflicts', p: 0.99 }),
    private failure?: SystemOneResult,
  ) {}
  ask(request: SystemOneRequest): Promise<SystemOneResult> {
    this.calls.push(request);
    if (this.failure) return Promise.resolve(this.failure);
    return Promise.resolve({
      route: request.route,
      model: 'fake-1',
      fallback_used: false,
      answers: request.questions.map((q) => ({
        id: q.id,
        label: this.script(q)?.label ?? null,
        p: this.script(q)?.p ?? null,
      })),
      cost_microusd: 7,
      latency_ms: 12,
    });
  }
}

async function decide(
  roomId: string,
  k: string,
  value: string,
  head: number,
  scope: 'room' | 'house' = 'house',
) {
  const rev = (
    await proposeDecisionCommand(t.db, r.proposer.actor, roomId, {
      commandKey: key(),
      key: k,
      value,
      rationale: '',
      releaseScope: scope,
      sourceMessageIds: [],
      expectedHeadRevNo: head,
    })
  ).body;
  await approveRevisionCommand(t.db, r.authority.actor, rev.id, {
    commandKey: key(),
    expectedHeadRevNo: head,
  });
  return rev;
}

async function enable(roomId: string): Promise<void> {
  await t.db
    .updateTable('room')
    .set({ judgments_enabled: true })
    .where('id', '=', roomId)
    .execute();
}

/** A new room of the House with the given members (all direct). */
async function makeRoom(memberIds: string[]): Promise<string> {
  const room = await t.db
    .insertInto('room')
    .values({
      workspace_id: r.workspaceId,
      house_id: r.houseId,
      kind: 'room',
      name: `Extra ${key()}`,
      judgments_enabled: true,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await t.db
    .insertInto('room_member')
    .values(
      memberIds.map((principal_id) => ({
        workspace_id: r.workspaceId,
        room_id: room.id,
        principal_id,
        access: 'direct' as const,
        roles: [],
        added_by: r.authority.principalId,
      })),
    )
    .execute();
  return room.id;
}

const seqOf = new Map<string, number>();
async function insertMessage(roomId: string, authorId: string, body: string): Promise<string> {
  const seq = 1_000_000 + (seqOf.get(roomId) ?? 0) + 1;
  seqOf.set(roomId, seq - 1_000_000);
  const m = await t.db
    .insertInto('message')
    .values({
      workspace_id: r.workspaceId,
      room_id: roomId,
      seq,
      author_principal_id: authorId,
      real_principal_id: authorId,
      body,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return m.id;
}

const payloadOf = (
  op: JudgmentEvaluatePayload['op'],
  subjectKind: JudgmentEvaluatePayload['subjectKind'],
  subjectId: string,
): JudgmentEvaluatePayload => ({ op, subjectKind, subjectId });

const rowsFor = (subjectId: string) =>
  t.db.selectFrom('judgment').selectAll().where('subject_id', '=', subjectId).execute();
const eventsOf = async (kind: string, roomId?: string) =>
  t.db
    .selectFrom('event')
    .selectAll()
    .where('kind', '=', kind)
    .$if(roomId !== undefined, (q) => q.where('room_id', '=', roomId as string))
    .execute();
const jobsFor = (subjectId: string) =>
  t.db
    .selectFrom('job')
    .selectAll()
    .where('kind', '=', 'judgment.evaluate')
    .where(sql<boolean>`payload->>'subjectId' = ${subjectId}`)
    .execute();

async function newDraft(body = RETRY_TEXT): Promise<{ artifactId: string; revisionId: string }> {
  const artifact = (
    await createArtifactCommand(t.db, r.lead.actor, r.frontendId, {
      commandKey: key(),
      controlGeneration: 0,
      title: 'Draft',
      body,
      basedOnDecisionRevisionIds: [],
      citesPublicationIds: [],
    })
  ).body;
  const rev = await t.db
    .selectFrom('artifact_revision')
    .select('id')
    .where('artifact_id', '=', artifact.id)
    .executeTakeFirstOrThrow();
  return { artifactId: artifact.id, revisionId: rev.id };
}

/** Every table except the ones a judgment may write, as sorted JSON rows (INV-11). */
async function snapshot(): Promise<Record<string, string[]>> {
  const skip = new Set([
    'judgment',
    'event',
    'notification',
    'job',
    'spend_day',
    'command_receipt',
    'kysely_migration',
    'kysely_migration_lock',
    'pgmigrations',
  ]);
  const tables = await sql<{ table_name: string }>`SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1`.execute(t.db);
  const out: Record<string, string[]> = {};
  for (const { table_name } of tables.rows) {
    if (skip.has(table_name)) continue;
    // appendEvent bumps `room.last_seq`: the event is the one allowed write that reaches `room`.
    const expr = table_name === 'room' ? sql`to_jsonb(x) - 'last_seq'` : sql`to_jsonb(x)`;
    const rows = await sql<{
      j: string;
    }>`SELECT ${expr}::text AS j FROM ${sql.table(table_name)} x ORDER BY 1`.execute(t.db);
    out[table_name] = rows.rows.map((x) => x.j);
  }
  return out;
}

beforeAll(async () => {
  t = await createTestDb();
  r = await decisionRooms(t.db);
  await enable(r.frontendId);
  await enable(r.backendId);
  // House-scope decision of the Backend room: Frontend readers all hold House grants.
  await decide(r.backendId, 'retry-rule', RETRY_VALUE, 0, 'house');
});
afterAll(async () => {
  await t.destroy();
});

describe('judgments', () => {
  it('INV-11 advisory only: a conflict answered at p 0.99 changes no table but judgment, event, notification, job', async () => {
    const d = await newDraft();
    const before = await snapshot();
    const client = new FakeClient();
    expect(
      await evaluateJudgment(
        t.db,
        client,
        payloadOf('conflict_warning', 'artifact_revision', d.revisionId),
      ),
    ).toBe('decided');
    expect(await snapshot()).toEqual(before);
    expect(client.calls).toHaveLength(1);
    const [row] = await rowsFor(d.revisionId);
    expect(row).toMatchObject({
      state: 'decided',
      model_route: 'judgments.default',
      model: 'fake-1',
    });
    const events = await eventsOf('judgment.decided', r.frontendId);
    const ev = events.find((e) => (e.payload as { subjectId: string }).subjectId === d.revisionId);
    expect(ev?.payload).toMatchObject({
      op: 'conflict_warning',
      label: 'conflicts',
      refs: [{ key: 'retry-rule', revNo: 1 }],
    });
    // The payload and the record carry no subject or decision text.
    expect(JSON.stringify(ev?.payload)).not.toContain('30 seconds');
    expect(JSON.stringify(row?.output)).not.toContain('30 seconds');
    const note = await t.db
      .selectFrom('notification')
      .selectAll()
      .where('dedupe_key', '=', `judgment:${row?.id}`)
      .executeTakeFirstOrThrow();
    expect(note).toMatchObject({
      principal_id: r.lead.principalId,
      priority: 2,
      kind: 'judgment.conflict',
      subject_kind: 'artifact',
      subject_id: d.artifactId,
    });
  });

  it('INV-11 provider down: the message is posted, the judgment is abstained, no event and no notification', async () => {
    const out = await postMessageCommand(t.db, r.lead.actor, r.frontendId, {
      commandKey: key(),
      body: 'We decided retries back off 30 seconds, max 3 attempts.',
      addressedIds: [],
    });
    expect(out.status).toBe(201);
    const id = (out.body as { message: { id: string } }).message.id;
    const [job] = await jobsFor(id);
    expect(job).toMatchObject({ lane: 'worker', max_attempts: 1 });
    const client = new FakeClient(undefined, { error: 'provider_unavailable' });
    const notesBefore = await t.db.selectFrom('notification').select('id').execute();
    expect(await evaluateJudgment(t.db, client, payloadOf('decision_chip', 'message', id))).toBe(
      'abstained',
    );
    expect((await rowsFor(id))[0]?.state).toBe('abstained');
    expect(
      (await eventsOf('judgment.decided')).filter(
        (e) => (e.payload as { subjectId: string }).subjectId === id,
      ),
    ).toHaveLength(0);
    expect(await t.db.selectFrom('notification').select('id').execute()).toHaveLength(
      notesBefore.length,
    );
  });

  it.each([
    ['kill_switch', 'skipped_budget'],
    ['spend_ceiling_reached', 'skipped_budget'],
    ['other', 'failed'],
  ] as const)('INV-11 %s -> %s and the subject is unaffected', async (error, state) => {
    const d = await newDraft();
    const before = await snapshot();
    const client = new FakeClient(undefined, { error });
    await evaluateJudgment(
      t.db,
      client,
      payloadOf('conflict_warning', 'artifact_revision', d.revisionId),
    );
    expect((await rowsFor(d.revisionId))[0]?.state).toBe(state);
    expect(await snapshot()).toEqual(before);
  });

  it('DN-8 p 0.94 records decided without an event; the message is not a chip below the length', async () => {
    const d = await newDraft();
    const client = new FakeClient(() => ({ label: 'conflicts', p: 0.94 }));
    await evaluateJudgment(
      t.db,
      client,
      payloadOf('conflict_warning', 'artifact_revision', d.revisionId),
    );
    expect((await rowsFor(d.revisionId))[0]).toMatchObject({ state: 'decided' });
    expect(
      (await eventsOf('judgment.decided')).filter(
        (e) => (e.payload as { subjectId: string }).subjectId === d.revisionId,
      ),
    ).toHaveLength(0);
    const short = await insertMessage(r.frontendId, r.lead.principalId, 'We decided: 30 s'); // 16 chars
    const c2 = new FakeClient(() => ({ label: 'decision', p: 0.99 }));
    expect(await evaluateJudgment(t.db, c2, payloadOf('decision_chip', 'message', short))).toBe(
      'ineligible',
    );
    expect(c2.calls).toHaveLength(0);
    const agentMsg = await insertMessage(
      r.frontendId,
      r.masterAgentId,
      'We decided retries back off 30 seconds forever',
    );
    expect(await evaluateJudgment(t.db, c2, payloadOf('decision_chip', 'message', agentMsg))).toBe(
      'ineligible',
    );
  });

  it('I-1 a room-scope decision of another room is never a candidate', async () => {
    await decide(
      r.backendId,
      'cache-rule',
      'Zebra cache purge runs nightly at midnight',
      0,
      'room',
    );
    const client = new FakeClient();
    const m = await insertMessage(
      r.frontendId,
      r.masterAgentId,
      'The zebra cache purge runs nightly at midnight.',
    );
    expect(await evaluateJudgment(t.db, client, payloadOf('conflict_warning', 'message', m))).toBe(
      'no_candidates',
    );
    expect(client.calls).toHaveLength(0);
    expect(await rowsFor(m)).toHaveLength(0);
  });

  it('I-1 a house-scope decision is a candidate only when every reader of the subject room holds a House grant', async () => {
    const granted = await makeRoom([r.lead.principalId, r.editor.principalId]);
    const withOutsider = await makeRoom([r.lead.principalId, r.outsider.principalId]);
    const ok = await insertMessage(granted, r.masterAgentId, RETRY_TEXT);
    const c1 = new FakeClient();
    await evaluateJudgment(t.db, c1, payloadOf('conflict_warning', 'message', ok));
    expect(c1.calls).toHaveLength(1);
    expect(c1.calls[0]?.questions[0]?.prompt).toContain(RETRY_VALUE);

    const bad = await insertMessage(withOutsider, r.masterAgentId, RETRY_TEXT);
    // One readable candidate (a decision of this room) and one that is not (the House's).
    const local = await t.db
      .insertInto('decision')
      .values({
        workspace_id: r.workspaceId,
        room_id: withOutsider,
        key: 'local-rule',
        head_rev_no: 1,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await t.db
      .insertInto('decision_revision')
      .values({
        decision_id: local.id,
        rev_no: 1,
        value: 'Retries use jitter locally',
        status: 'approved',
        proposed_by: r.lead.principalId,
        decided_by: r.lead.principalId,
        decided_at: new Date(),
      })
      .execute();
    const c2 = new FakeClient();
    expect(await evaluateJudgment(t.db, c2, payloadOf('conflict_warning', 'message', bad))).toBe(
      'decided',
    );
    // A gateway call happens, and the non-readable decision's text is absent from every question.
    expect(c2.calls).toHaveLength(1);
    expect(c2.calls[0]?.questions).toHaveLength(1);
    expect(JSON.stringify(c2.calls)).toContain('jitter locally');
    expect(JSON.stringify(c2.calls)).not.toContain('30 seconds');
  });

  it('INV-24 the same job twice: one row, one gateway call, one event', async () => {
    const d = await newDraft();
    const client = new FakeClient();
    const p = payloadOf('conflict_warning', 'artifact_revision', d.revisionId);
    expect(await evaluateJudgment(t.db, client, p)).toBe('decided');
    expect(await evaluateJudgment(t.db, client, p)).toBe('cached');
    expect(client.calls).toHaveLength(1);
    expect(await rowsFor(d.revisionId)).toHaveLength(1);
    expect(
      (await eventsOf('judgment.decided')).filter(
        (e) => (e.payload as { subjectId: string }).subjectId === d.revisionId,
      ),
    ).toHaveLength(1);
  });

  it('INV-23 a failure injected after the event leaves the row requested and no event', async () => {
    const d = await newDraft();
    testHooks.afterEvent = () => Promise.reject(new Error('injected failure'));
    try {
      await expect(
        evaluateJudgment(
          t.db,
          new FakeClient(),
          payloadOf('conflict_warning', 'artifact_revision', d.revisionId),
        ),
      ).rejects.toThrow('injected failure');
    } finally {
      testHooks.afterEvent = undefined;
    }
    expect((await rowsFor(d.revisionId))[0]?.state).toBe('requested');
    expect(
      (await eventsOf('judgment.decided')).filter(
        (e) => (e.payload as { subjectId: string }).subjectId === d.revisionId,
      ),
    ).toHaveLength(0);
  });

  it('DN-8 room cap: 210 concurrent evaluations of distinct subjects leave exactly 200 rows not skipped_budget', async () => {
    const room = await makeRoom([r.lead.principalId]);
    const ids: string[] = [];
    for (let i = 0; i < 210; i++)
      ids.push(
        await insertMessage(
          room,
          r.lead.principalId,
          `We decided on option number ${i} for the release`,
        ),
      );
    const client = new FakeClient(() => ({ label: 'not_decision', p: 0.6 }));
    await Promise.all(
      ids.map((id) => evaluateJudgment(t.db, client, payloadOf('decision_chip', 'message', id))),
    );
    const rows = await t.db
      .selectFrom('judgment')
      .select('state')
      .where('room_id', '=', room)
      .execute();
    expect(rows.filter((x) => x.state !== 'skipped_budget')).toHaveLength(200);
    expect(rows.filter((x) => x.state === 'skipped_budget')).toHaveLength(10);
    expect(client.calls.length).toBeLessThanOrEqual(200);
  }, 120_000);

  it('DN-8 judgments_enabled false -> no job for each of the five trigger events', async () => {
    const off = await t.db
      .insertInto('room')
      .values({
        workspace_id: r.workspaceId,
        house_id: r.houseId,
        kind: 'room',
        name: `Off ${key()}`,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const kinds = [
      'message.created',
      'artifact.created',
      'artifact.revision_saved',
      'task.created',
      'task.updated',
    ] as const;
    const subject = crypto.randomUUID();
    await withTx(t.db, async (tx) => {
      for (const kind of kinds) {
        await appendEvent(tx, {
          workspaceId: r.workspaceId,
          roomId: off.id,
          kind,
          subjectKind: kind.startsWith('message')
            ? 'message'
            : kind.startsWith('task')
              ? 'task'
              : 'artifact',
          subjectId: subject,
          actorPrincipalId: r.lead.principalId,
          realPrincipalId: r.lead.principalId,
          payload: { revNo: 1 },
        });
      }
    });
    expect(await jobsFor(subject)).toHaveLength(0);
  });

  it('trigger: task.created and task.updated get distinct dedupe keys; an agent message is a conflict_warning', async () => {
    const task = (
      await createTaskCommand(t.db, r.lead.actor, r.frontendId, {
        commandKey: key(),
        controlGeneration: 0,
        kind: 'work',
        title: 'Retry handling',
        brief: RETRY_TEXT,
        expectedResult: 'Done',
        completionRequires: ['work'],
        dependsOn: [],
      })
    ).body;
    expect((await jobsFor(task.id))[0]?.dedupe_key).toMatch(/^judgment:conflict_warning:.+:1:\d+$/);
    await withTx(t.db, (tx) =>
      enqueueJudgmentForEvent(tx, {
        workspaceId: r.workspaceId,
        roomId: r.frontendId,
        kind: 'task.updated',
        subjectId: task.id,
        actorPrincipalId: r.lead.principalId,
        seq: 9999,
        payload: { taskId: task.id, fields: ['brief'] },
      }),
    );
    expect(new Set((await jobsFor(task.id)).map((j) => j.dedupe_key)).size).toBe(2);
    const before = (await jobsFor(task.id)).length;
    for (const [seq, payload] of [
      [10_001, { taskId: task.id, stale: true }],
      [10_002, { taskId: task.id, stale: false }],
      [10_003, { taskId: task.id, fields: ['expected_result'] }],
    ] as const) {
      await withTx(t.db, (tx) =>
        enqueueJudgmentForEvent(tx, {
          workspaceId: r.workspaceId,
          roomId: r.frontendId,
          kind: 'task.updated',
          subjectId: task.id,
          actorPrincipalId: r.lead.principalId,
          seq,
          payload,
        }),
      );
    }
    // None for subjects the watcher marked stale, for a claim's stale:false, or for non-brief edits.
    expect((await jobsFor(task.id)).length).toBe(before);
    const agentId = crypto.randomUUID();
    await withTx(t.db, (tx) =>
      enqueueJudgmentForEvent(tx, {
        workspaceId: r.workspaceId,
        roomId: r.frontendId,
        kind: 'message.created',
        subjectId: agentId,
        actorPrincipalId: r.masterAgentId,
        seq: 1,
        payload: undefined,
      }),
    );
    expect((await jobsFor(agentId))[0]?.payload).toMatchObject({
      op: 'conflict_warning',
      subjectKind: 'message',
    });
    // Re-evaluating the task with an unchanged brief is a cache hit: still one row.
    const client = new FakeClient();
    const p = payloadOf('conflict_warning', 'task', task.id);
    await evaluateJudgment(t.db, client, p);
    await evaluateJudgment(t.db, client, p);
    expect(await rowsFor(task.id)).toHaveLength(1);
  });

  it('approving v2 enqueues a re-check for open tasks, capped, and the new revision gives a new digest', async () => {
    const task = (
      await createTaskCommand(t.db, r.lead.actor, r.frontendId, {
        commandKey: key(),
        controlGeneration: 0,
        kind: 'work',
        title: 'Back off rules',
        brief: 'Implement the retry back off',
        expectedResult: 'Done',
        completionRequires: ['work'],
        dependsOn: [],
      })
    ).body;
    const before = (await jobsFor(task.id)).length;
    await decide(
      r.backendId,
      'retry-rule',
      'Retries back off 60 seconds, max 5 attempts',
      1,
      'house',
    );
    const jobs = await jobsFor(task.id);
    expect(jobs.length).toBe(before + 1);
    expect(jobs.some((j) => /:rc:/.test(j.dedupe_key ?? ''))).toBe(true);
  });

  it('INV-02 dismiss: another workspace and a non-reader get not_found; a reader dismisses once, idempotently', async () => {
    const d = await newDraft();
    await evaluateJudgment(
      t.db,
      new FakeClient(),
      payloadOf('conflict_warning', 'artifact_revision', d.revisionId),
    );
    const judgment = (await rowsFor(d.revisionId))[0];
    const id = judgment?.id as string;
    const other = await decisionRooms(t.db);
    await expect(
      dismissJudgmentCommand(t.db, other.authority.actor, id, { commandKey: key() }),
    ).rejects.toMatchObject({ code: 'not_found' });
    await expect(
      dismissJudgmentCommand(t.db, r.outsider.actor, id, { commandKey: key() }),
    ).rejects.toMatchObject({ code: 'not_found' });

    const before = await snapshot();
    const first = await dismissJudgmentCommand(t.db, r.editor.actor, id, { commandKey: key() });
    expect(first.status).toBe(204);
    const after = await snapshot();
    expect(after).toEqual(before);
    const row = await t.db
      .selectFrom('judgment')
      .select(['dismissed_at', 'dismissed_by'])
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
    expect(row.dismissed_by).toBe(r.editor.principalId);
    const dismissed = () => eventsOf('judgment.dismissed', r.frontendId);
    const count = (await dismissed()).length;
    const second = await dismissJudgmentCommand(t.db, r.lead.actor, id, { commandKey: key() });
    expect(second.status).toBe(204);
    expect((await dismissed()).length).toBe(count);
  });

  it.each(['provider_unavailable', 'kill_switch', 'spend_ceiling_reached'] as const)(
    'a transient %s is not cached: the next trigger evaluates again; a redelivery of a decided one is one call',
    async (error) => {
      const d = await newDraft();
      const p = payloadOf('conflict_warning', 'artifact_revision', d.revisionId);
      const down = new FakeClient(undefined, { error });
      await evaluateJudgment(t.db, down, p);
      expect(down.calls).toHaveLength(1);
      const up = new FakeClient();
      expect(await evaluateJudgment(t.db, up, p)).toBe('decided');
      expect(up.calls).toHaveLength(1);
      expect(await rowsFor(d.revisionId)).toHaveLength(1);
      expect(await evaluateJudgment(t.db, up, p)).toBe('cached');
      expect(up.calls).toHaveLength(1);
    },
  );

  it('an abstention from a null answer is cached', async () => {
    const d = await newDraft();
    const p = payloadOf('conflict_warning', 'artifact_revision', d.revisionId);
    const nulls = new FakeClient(() => ({ label: null, p: null }));
    expect(await evaluateJudgment(t.db, nulls, p)).toBe('abstained');
    expect(await evaluateJudgment(t.db, new FakeClient(), p)).toBe('cached');
  });

  it('approval re-check skips a task the watcher marked stale, and still covers a fresh one', async () => {
    const mk = async (title: string) =>
      (
        await createTaskCommand(t.db, r.lead.actor, r.frontendId, {
          commandKey: key(),
          controlGeneration: 0,
          kind: 'work',
          title,
          brief: 'Plan the stale rule',
          expectedResult: 'Done',
          completionRequires: ['work'],
          dependsOn: [],
        })
      ).body;
    const staleTask = await mk('Owns a stale draft');
    const freshTask = await mk('Unrelated');
    const v1 = await decide(r.backendId, 'stale-rule', 'Stale rule one', 0, 'house');
    await createArtifactCommand(t.db, r.lead.actor, r.frontendId, {
      commandKey: key(),
      controlGeneration: 0,
      title: 'Draft on v1',
      body: 'text',
      taskId: staleTask.id,
      basedOnDecisionRevisionIds: [v1.id],
      citesPublicationIds: [],
    });
    const v2 = await decide(r.backendId, 'stale-rule', 'Stale rule two', 1, 'house');
    const marked = await t.db
      .selectFrom('task')
      .select('stale')
      .where('id', '=', staleTask.id)
      .executeTakeFirstOrThrow();
    expect(marked.stale).toBe(true);
    const rcFor = async (id: string) =>
      (await jobsFor(id)).filter((j) => (j.dedupe_key ?? '').endsWith(`:rc:${v2.id}`)).length;
    expect(await rcFor(staleTask.id)).toBe(0);
    expect(await rcFor(freshTask.id)).toBe(1);
  });

  it('approval re-check: a first approval and a later one each enqueue for open tasks', async () => {
    const task = (
      await createTaskCommand(t.db, r.lead.actor, r.frontendId, {
        commandKey: key(),
        controlGeneration: 0,
        kind: 'work',
        title: 'Cache purge',
        brief: 'Plan the purge',
        expectedResult: 'Done',
        completionRequires: ['work'],
        dependsOn: [],
      })
    ).body;
    const rc = async () =>
      (await jobsFor(task.id)).filter((j) => /:rc:/.test(j.dedupe_key ?? '')).length;
    expect(await rc()).toBe(0);
    await decide(r.backendId, 'purge-rule', 'Purge nightly', 0, 'house');
    expect(await rc()).toBe(1);
    await decide(r.backendId, 'purge-rule', 'Purge weekly', 1, 'house');
    expect(await rc()).toBe(2);
  });
});
