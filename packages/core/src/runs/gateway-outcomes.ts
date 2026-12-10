import type { RunError } from '@koinos/contracts';
import { withTx, type Db, type Tx } from '@koinos/db';
import { emitReplyRequestEvent } from '../chat/reply-requests.js';
import { appendEvent } from '../feed/append.js';
import { endRunInTx, nextUtcResume } from './end.js';

/** Mirrors `RefusalReason` of `@koinos/gateway`, which core does not import (02). */
export type GatewayRefusal = 'run' | 'workspace' | 'global' | 'kill_switch';

const ERROR_FOR: Record<GatewayRefusal, RunError> = {
  run: 'budget',
  workspace: 'spend_ceiling_reached',
  global: 'spend_ceiling_reached',
  kill_switch: 'kill_switch',
};

export interface GatewayRunOutcomes {
  refuse(runId: string, reason: GatewayRefusal): Promise<void>;
  /** `starting | running` to `paused_provider` (event `run.paused_provider`); a repeat changes nothing. */
  pause(runId: string): Promise<void>;
  /** `paused_provider` to `running` (event `run.running`); a repeat changes nothing. */
  resume(runId: string): Promise<void>;
  fail(runId: string, error: 'provider_unavailable' | 'stream_error'): Promise<void>;
}

/** Moves a run between `running` and `paused_provider` and refreshes its request's chip event. */
async function moveRun(
  tx: Tx,
  runId: string,
  from: readonly string[],
  to: 'running' | 'paused_provider',
): Promise<void> {
  const run = await tx
    .updateTable('run')
    .set({ state: to })
    .where('id', '=', runId)
    .where('state', 'in', from)
    .returningAll()
    .executeTakeFirst();
  if (!run) return;
  await appendEvent(tx, {
    workspaceId: run.workspace_id,
    roomId: run.room_id,
    kind: to === 'running' ? 'run.running' : 'run.paused_provider',
    subjectKind: 'run',
    subjectId: run.id,
    actorPrincipalId: run.agent_principal_id,
    realPrincipalId: run.agent_principal_id,
    payload: { runId: run.id, error: null },
  });
  if (!run.reply_request_id) return;
  const request = await tx
    .selectFrom('reply_request')
    .selectAll()
    .where('id', '=', run.reply_request_id)
    .where('state', '=', 'running')
    .executeTakeFirst();
  // The chip's DTO carries `pausedProvider`, so the request event is written again.
  if (request) {
    await emitReplyRequestEvent(tx, request, run.agent_principal_id, run.agent_principal_id);
  }
}

/**
 * The run effects of the gateway (08 §5, INV-30). A refusal ends the run `failed`, revokes its
 * token and fails its reply request in one transaction, before the gateway answers the HTTP
 * request; a daily ceiling instead puts the request back to `queued` for the next UTC day (DN-12).
 * A run that already ended changes nothing.
 */
export function gatewayRunOutcomes(db: Db, now: () => Date = () => new Date()): GatewayRunOutcomes {
  return {
    async refuse(runId, reason) {
      const daily = reason === 'workspace' || reason === 'global';
      await withTx(db, (tx) =>
        endRunInTx(tx, {
          runId,
          outcome: 'failed',
          error: ERROR_FOR[reason],
          ...(daily ? { requeueAt: nextUtcResume(now()) } : {}),
        }),
      );
    },
    pause: (runId) =>
      withTx(db, (tx) => moveRun(tx, runId, ['starting', 'running'], 'paused_provider')),
    resume: (runId) => withTx(db, (tx) => moveRun(tx, runId, ['paused_provider'], 'running')),
    async fail(runId, error) {
      await withTx(db, (tx) => endRunInTx(tx, { runId, outcome: 'failed', error }));
    },
  };
}
