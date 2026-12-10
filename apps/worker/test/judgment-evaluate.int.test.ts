import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { enqueue } from '@koinos/db';
import { decisionRooms, startFakeProvider } from '@koinos/testkit';
import { createTestDb, fakeModels, startWebApp } from '@koinos/testkit/web-app';
import { describe, expect, it } from 'vitest';
import { judgmentEvaluateHandler } from '../src/handlers/judgment-evaluate.js';
import { createSystemOneClient } from '../src/judgments/systemone-client.js';
import { runOnce } from '../src/loop.js';

const SERVICE_TOKEN = 'service-token-for-judgment-worker-tests';

interface Options {
  p1?: Parameters<typeof startFakeProvider>[0];
  p2?: Parameters<typeof startFakeProvider>[0];
  killSwitch?: boolean;
}

/**
 * Runs the worker's `judgment.evaluate` job over the real `/gateway/v1/systemone` route and the
 * fake providers (not a fake fetch), for one conflicting agent message in a room with one decision.
 */
async function scenario(options: Options) {
  const t = await createTestDb();
  const p1 = await startFakeProvider({ ...options.p1 });
  const p2 = await startFakeProvider({ apiKey: 'fake2-key', ...options.p2 });
  const web = await startWebApp(t, {
    models: fakeModels(p1, p2),
    serviceToken: SERVICE_TOKEN,
    gateway: { pauseMaxSeconds: 0 },
    spend: {
      workspaceCeilingMicrousd: 5_000_000,
      globalCeilingMicrousd: 25_000_000,
      killSwitch: options.killSwitch ?? false,
    },
  });
  const tmp = mkdtempSync(join(tmpdir(), 'koinos-judgment-'));
  try {
    const r = await decisionRooms(t.db);
    await t.db
      .updateTable('room')
      .set({ judgments_enabled: true })
      .where('id', '=', r.backendId)
      .execute();
    const decision = await t.db
      .insertInto('decision')
      .values({
        workspace_id: r.workspaceId,
        room_id: r.backendId,
        key: 'retry-rule',
        head_rev_no: 1,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await t.db
      .insertInto('decision_revision')
      .values({
        decision_id: decision.id,
        rev_no: 1,
        value: 'Retries back off 30 seconds, max 3 attempts',
        status: 'approved',
        proposed_by: r.proposer.principalId,
        decided_by: r.authority.principalId,
        decided_at: new Date(),
      })
      .execute();
    const message = await t.db
      .insertInto('message')
      .values({
        workspace_id: r.workspaceId,
        room_id: r.backendId,
        seq: 1_000_000,
        author_principal_id: r.masterAgentId,
        real_principal_id: r.masterAgentId,
        body: 'We will retry every second with no backoff.',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await enqueue(t.db, {
      lane: 'worker',
      kind: 'judgment.evaluate',
      workspaceId: r.workspaceId,
      payload: { op: 'conflict_warning', subjectKind: 'message', subjectId: message.id },
      dedupeKey: `judgment:conflict_warning:${message.id}:1`,
      maxAttempts: 1,
    });
    const handled = await runOnce({
      db: t.db,
      heartbeatPath: join(tmp, 'heartbeat'),
      handlers: {
        'judgment.evaluate': judgmentEvaluateHandler(
          createSystemOneClient({ baseUrl: web.url, token: SERVICE_TOKEN }),
        ),
      },
    });
    const row = await t.db
      .selectFrom('judgment')
      .select(['state', 'model_route', 'output'])
      .where('subject_id', '=', message.id)
      .executeTakeFirstOrThrow();
    const events = await t.db
      .selectFrom('event')
      .select('id')
      .where('kind', '=', 'judgment.decided')
      .where('room_id', '=', r.backendId)
      .execute();
    const job = await t.db
      .selectFrom('job')
      .select('state')
      .where('kind', '=', 'judgment.evaluate')
      .executeTakeFirstOrThrow();
    return { handled, row, events: events.length, job: job.state, p1, p2 };
  } finally {
    await p1.close();
    await p2.close();
    await Promise.race([web.close(), new Promise((r) => setTimeout(r, 1500))]);
    await t.destroy();
    rmSync(tmp, { recursive: true, force: true });
  }
}

describe('judgment.evaluate over the real systemone route', () => {
  it('the primary answers: decided, one event, the fallback is never called', async () => {
    const s = await scenario({});
    expect(s.handled).toBe(1);
    expect(s.job).toBe('done');
    expect(s.row).toMatchObject({ state: 'decided', model_route: 'judgments.default' });
    expect(s.row.output).toMatchObject({ label: 'conflicts', shown: true, fallbackUsed: false });
    expect(s.events).toBe(1);
    expect(s.p2.requests).toHaveLength(0);
  });

  it('primary 503: the fallback answers and the record says so', async () => {
    const s = await scenario({ p1: { failStatus: 503 } });
    expect(s.row.state).toBe('decided');
    expect(s.row.model_route).toBe('judgments.fallback');
    expect(s.row.output).toMatchObject({ fallbackUsed: true });
    expect(s.p2.requests.length).toBeGreaterThan(0);
  });

  it('both providers 503: abstained, no event', async () => {
    const s = await scenario({ p1: { failStatus: 503 }, p2: { failStatus: 503 } });
    expect(s.row.state).toBe('abstained');
    expect(s.events).toBe(0);
  });

  it('kill switch: skipped_budget, no provider request, no event', async () => {
    const s = await scenario({ killSwitch: true });
    expect(s.row.state).toBe('skipped_budget');
    expect(s.p1.requests).toHaveLength(0);
    expect(s.events).toBe(0);
  });
});
