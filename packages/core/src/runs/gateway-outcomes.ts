import type { RunError } from '@koinos/contracts';
import { withTx, type Db } from '@koinos/db';
import { endRunInTx } from './end.js';

/** Mirrors `RefusalReason` of `@koinos/gateway`, which core does not import (02). */
export type GatewayRefusal = 'run' | 'workspace' | 'global' | 'kill_switch';

const ERROR_FOR: Record<GatewayRefusal, RunError> = {
  run: 'budget',
  workspace: 'spend_ceiling_reached',
  global: 'spend_ceiling_reached',
  kill_switch: 'kill_switch',
};

/**
 * The run effects of a gateway refusal (08 §5, INV-30): the run ends `failed`, its token is
 * revoked and its reply request is failed in one transaction (`endRunInTx`), before the gateway
 * answers the HTTP request. A run that already ended changes nothing.
 */
export function gatewayRunOutcomes(db: Db): {
  refuse(runId: string, reason: GatewayRefusal): Promise<void>;
} {
  return {
    async refuse(runId, reason) {
      await withTx(db, (tx) =>
        endRunInTx(tx, { runId, outcome: 'failed', error: ERROR_FOR[reason] }),
      );
    },
  };
}
