import {
  DECISION_CHIP_MIN_CHARS,
  ROOM_DAILY_JUDGMENT_CAP,
  type JudgmentDecidedPayload,
  type JudgmentEvaluatePayload,
  type SystemOneResponse,
} from '@koinos/contracts';
import { withTx, type Db } from '@koinos/db';
import { sql } from 'kysely';
import { systemPrincipalId } from '../authz/roles.js';
import { appendEvent } from '../feed/append.js';
import { writeNotification } from '../notifications/write.js';
import { conflictCandidates, type Candidate } from './candidates.js';
import { judgmentDigest } from './digest.js';
import { OPS } from './ops/index.js';
import { isFailure, type SystemOneClient } from './ports.js';
import { loadSubject, type JudgmentSubject } from './subjects.js';
import type { JudgmentOp, Verdict } from './types.js';
import { MAX_SUBJECT_CHARS, truncate } from './untrusted.js';

/** Test seam (INV-23): runs after `judgment.decided` was appended and before the record commits. */
export const testHooks: { afterEvent?: (() => Promise<void>) | undefined } = {};

/** Marks an outcome that is not cached: a later trigger evaluates the same digest again. */
const TRANSIENT = JSON.stringify({ transient: true });

export type EvaluateOutcome =
  | 'ineligible'
  | 'no_candidates'
  | 'cached'
  | 'skipped_budget'
  | 'decided'
  | 'abstained'
  | 'failed'
  | 'superseded';

function eligible(op: JudgmentEvaluatePayload['op'], s: JudgmentSubject): boolean {
  if (!s.judgmentsEnabled) return false;
  if (op === 'decision_chip') {
    return (
      s.kind === 'message' &&
      s.authorKind === 'user' &&
      s.text.trim().length >= DECISION_CHIP_MIN_CHARS
    );
  }
  if (s.kind === 'message') return s.authorKind === 'agent' || s.authorKind === 'external_agent';
  return true;
}

/**
 * `judgment.evaluate` (08 §6, INV-11): advisory only. The record is inserted first (the digest is
 * the cache and the idempotency key, INV-24), the model is called outside any transaction, and the
 * outcome plus its event and notification commit together (INV-23). Never writes any table other
 * than `judgment`, `event`, `notification` and `job`.
 */
export async function evaluateJudgment(
  db: Db,
  client: SystemOneClient,
  payload: JudgmentEvaluatePayload,
): Promise<EvaluateOutcome> {
  const subject = await loadSubject(db, payload.subjectKind, payload.subjectId);
  if (!subject || !eligible(payload.op, subject)) return 'ineligible';

  const text = truncate(subject.text, MAX_SUBJECT_CHARS);
  let candidates: Candidate[] = [];
  if (payload.op === 'conflict_warning') {
    candidates = await conflictCandidates(db, subject);
    if (candidates.length === 0) return 'no_candidates';
  }
  const def = OPS[payload.op] as JudgmentOp<{ text: string; candidates: Candidate[] }>;
  const input = { text, candidates };
  const digest = judgmentDigest({
    workspaceId: subject.workspaceId,
    op: def.op,
    opVersion: def.version,
    subjectKind: subject.kind,
    subjectId: subject.id,
    input: { text, candidates: candidates.map((c) => c.revisionId) },
  });

  // Transaction A: the record, the room cap and the cache check, serialized per room.
  const claimed = await withTx(db, async (tx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`judgment-cap:${subject.roomId}`}))`.execute(
      tx,
    );
    const row = await tx
      .insertInto('judgment')
      .values({
        workspace_id: subject.workspaceId,
        room_id: subject.roomId,
        op: def.op,
        op_version: def.version,
        subject_kind: subject.kind,
        subject_id: subject.id,
        input_digest: digest,
        model_route: def.route,
      })
      .onConflict((oc) => oc.columns(['op', 'op_version', 'input_digest']).doNothing())
      .returning('id')
      .executeTakeFirst();
    let id = row?.id;
    if (!id) {
      // Only a decided row or an abstention from a null answer is a cache hit (ruling on #55). A
      // transient outcome (budget, provider down, failure) is evaluated again on a later trigger.
      const prior = await tx
        .selectFrom('judgment')
        .select(['id', 'state', 'output'])
        .where('op', '=', def.op)
        .where('op_version', '=', def.version)
        .where('input_digest', '=', digest)
        .forUpdate()
        .executeTakeFirst();
      const transient =
        prior !== undefined &&
        prior.state !== 'requested' &&
        prior.state !== 'decided' &&
        (prior.output as { transient?: boolean } | null)?.transient === true;
      if (!prior || !transient) return null;
      await tx
        .updateTable('judgment')
        .set({ state: 'requested', output: null, created_at: sql`now()` })
        .where('id', '=', prior.id)
        .execute();
      id = prior.id;
    }
    const used = await sql<{ n: string }>`SELECT count(*) AS n FROM judgment
      WHERE room_id = ${subject.roomId} AND id <> ${id} AND state <> 'skipped_budget'
        AND created_at >= (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')`.execute(
      tx,
    );
    if (Number(used.rows[0]?.n ?? 0) >= ROOM_DAILY_JUDGMENT_CAP) {
      await tx
        .updateTable('judgment')
        .set({ state: 'skipped_budget', output: TRANSIENT })
        .where('id', '=', id)
        .execute();
      return { id, capped: true };
    }
    return { id, capped: false };
  });
  if (!claimed) return 'cached';
  if (claimed.capped) return 'skipped_budget';

  // Outside any transaction: the call can take seconds.
  let result: Awaited<ReturnType<SystemOneClient['ask']>>;
  try {
    result = await client.ask({
      workspace_id: subject.workspaceId,
      route: def.route,
      questions: def.questions(input),
    });
  } catch {
    result = { error: 'other' };
  }

  if (isFailure(result)) {
    const state =
      result.error === 'kill_switch' || result.error === 'spend_ceiling_reached'
        ? 'skipped_budget'
        : result.error === 'provider_unavailable'
          ? 'abstained'
          : 'failed';
    await settle(db, claimed.id, { state });
    return state;
  }

  const verdict = def.decide(input, result.answers);
  return withTx(db, async (tx) => {
    const updated = await tx
      .updateTable('judgment')
      .set({
        state: verdict.state,
        model: result.model,
        model_route: result.route,
        confidence: verdict.p,
        latency_ms: result.latency_ms,
        cost_microusd: result.cost_microusd,
        output: outputOf(verdict, result),
      })
      .where('id', '=', claimed.id)
      .where('state', '=', 'requested')
      .returning('id')
      .executeTakeFirst();
    if (!updated) return 'superseded' as const;
    if (verdict.shown) {
      const system = await systemPrincipalId(tx, subject.workspaceId);
      const event: JudgmentDecidedPayload = {
        judgmentId: claimed.id,
        op: def.op,
        subjectKind: subject.kind,
        subjectId: subject.id,
        label: verdict.label,
        p: verdict.p,
        refs: verdict.refs.map((c) => ({
          decisionId: c.decisionId,
          decisionRevisionId: c.revisionId,
          key: c.key,
          revNo: c.revNo,
        })),
      };
      await appendEvent(tx, {
        workspaceId: subject.workspaceId,
        roomId: subject.roomId,
        kind: 'judgment.decided',
        subjectKind: 'judgment',
        subjectId: claimed.id,
        actorPrincipalId: system,
        realPrincipalId: system,
        payload: event,
      });
      await testHooks.afterEvent?.();
      if (def.op === 'conflict_warning' && subject.notifyPrincipalId) {
        // P2, a reference only, never the subject's or the decision's text (INV-26).
        await writeNotification(tx, {
          workspaceId: subject.workspaceId,
          principalId: subject.notifyPrincipalId,
          priority: 2,
          kind: 'judgment.conflict',
          roomId: subject.roomId,
          subjectKind: subject.notifySubject.kind,
          subjectId: subject.notifySubject.id,
          dedupeKey: `judgment:${claimed.id}`,
        });
      }
    }
    return verdict.state;
  });
}

/** Records a terminal state without an answer. */
async function settle(
  db: Db,
  id: string,
  set: { state: 'abstained' | 'failed' | 'skipped_budget' },
): Promise<void> {
  await db
    .updateTable('judgment')
    .set({ ...set, output: TRANSIENT })
    .where('id', '=', id)
    .where('state', '=', 'requested')
    .execute();
}

/** Labels, probabilities and ids only; never subject or decision text (08 §6). */
function outputOf(v: Verdict, r: SystemOneResponse): string {
  return JSON.stringify({
    label: v.label,
    p: v.p,
    shown: v.shown,
    refs: v.refs.map((c) => ({ decisionRevisionId: c.revisionId, key: c.key, revNo: c.revNo })),
    answers: v.answers,
    fallbackUsed: r.fallback_used,
  });
}
