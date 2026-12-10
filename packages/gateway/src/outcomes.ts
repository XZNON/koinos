/** Why a call was refused before the provider: a spend scope, or the kill switch. */
export type RefusalReason = 'run' | 'workspace' | 'global' | 'kill_switch';

/**
 * Run effects the gateway needs but may not import from `core` (02). `core/runs/gateway-outcomes.ts`
 * implements it; `apps/web` wires it in. `refuse` must have committed (run ended, token revoked,
 * reply request failed) when it resolves, because the caller answers the HTTP request after it.
 */
export interface RunOutcomes {
  refuse(runId: string, reason: RefusalReason): Promise<void>;
}
