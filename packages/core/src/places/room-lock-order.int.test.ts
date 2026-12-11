import type { Connector } from '@koinos/contracts';
import { withTx } from '@koinos/db';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { sendRoom, type SendRoom } from '@koinos/testkit';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectorRegistry } from '../connectors/registry.js';
import '../sends/access-loss.js';
import { proposeSendCommand } from '../sends/actions.js';
import { approveCommand } from '../sends/approvals.js';
import { createArtifactCommand } from '../sends/artifacts.js';
import { revokeGrantCommand } from './houses.js';

let t: TestDb;
const connectors = connectorRegistry([{ id: 'jira' } as unknown as Connector]);
let n = 0;
const key = (): string => `01900000-0000-7000-8000-${(++n).toString(16).padStart(12, '0')}`;

beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

async function waitBlocked(count: number, timeoutMs = 8000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const res = await sql<{ n: string }>`
      SELECT count(*)::text AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`.execute(t.db);
    if (Number(res.rows[0]?.n ?? 0) >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`fewer than ${count} backends are blocked on a lock`);
}

type Settled = { ok: true } | { ok: false; code: string };
const settle = (p: Promise<unknown>): Promise<Settled> =>
  p.then(
    () => ({ ok: true as const }),
    (e: { code?: string }) => ({ ok: false as const, code: e.code ?? 'error' }),
  );

/** An approved send by the publisher in the room of `r`; returns the approval ID. */
async function approvedSend(r: SendRoom): Promise<string> {
  const artifact = (
    await createArtifactCommand(t.db, r.lead.actor, r.roomId, {
      commandKey: key(),
      controlGeneration: 0,
      title: 't',
      body: 'hello',
      basedOnDecisionRevisionIds: [],
      citesPublicationIds: [],
    })
  ).body;
  const action = (
    await proposeSendCommand(t.db, r.lead.actor, connectors, artifact.id, {
      commandKey: key(),
      controlGeneration: 0,
      connector: 'jira',
      operation: 'comment.create',
      target: { issueKey: 'CKO-1' },
      audience: { issue: true },
    })
  ).body;
  return (
    await approveCommand(t.db, r.publisher.actor, action.id, {
      commandKey: key(),
      artifactRevisionId: action.artifactRevisionId,
      target: action.target,
      audience: action.audience,
    })
  ).body.id;
}

describe('04 Lock order: rooms in sorted ID order (deadlock-capable)', () => {
  it('revokeGrant vs a path that locks two rooms in sorted order never deadlocks', async () => {
    const r = await sendRoom(t.db, { installation: true });
    // `lo`: the room holding the publisher's active approval. `hi` (created later, so a greater
    // ID): a room the publisher leads, orphaned by the revocation.
    const lo = r.roomId;
    const approvalId = await approvedSend(r);
    const hi = (
      await t.db
        .insertInto('room')
        .values({
          workspace_id: r.workspaceId,
          house_id: r.houseId,
          kind: 'room',
          name: 'Led by the publisher',
          lead_principal_id: r.publisher.principalId,
        })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    expect(hi > lo).toBe(true);

    let revoke: Promise<Settled> | undefined;
    const sorted = await settle(
      withTx(t.db, async (tx) => {
        // The sorted path's first lock.
        await tx.selectFrom('room').select('id').where('id', '=', lo).forUpdate().execute();
        revoke = settle(
          revokeGrantCommand(t.db, r.lead.actor, r.houseId, r.publisher.principalId, key()),
        );
        await waitBlocked(1);
        // Its next lock, with the revocation proven queued.
        await tx.selectFrom('room').select('id').where('id', '=', hi).forUpdate().execute();
      }),
    );
    expect(await revoke).toEqual({ ok: true });
    expect(sorted).toEqual({ ok: true });
    const approval = await t.db
      .selectFrom('approval')
      .select(['state', 'retired_reason'])
      .where('id', '=', approvalId)
      .executeTakeFirstOrThrow();
    expect(approval).toEqual({ state: 'retired', retired_reason: 'grant_revoked' });
    const room = await t.db
      .selectFrom('room')
      .select('lead_principal_id')
      .where('id', '=', hi)
      .executeTakeFirstOrThrow();
    expect(room.lead_principal_id).not.toBe(r.publisher.principalId);
  });
});
