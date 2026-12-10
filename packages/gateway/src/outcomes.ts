/** Why a call was refused before the provider: a spend scope, or the kill switch. */
export type RefusalReason = 'run' | 'workspace' | 'global' | 'kill_switch';

/**
 * Run effects the gateway needs but may not import from `core` (02). `core/runs/gateway-outcomes.ts`
 * implements it; `apps/web` wires it in. `refuse` and `fail` must have committed (run ended, token
 * revoked, reply request settled) when they resolve, because the caller answers the HTTP request
 * after them. `pause` and `resume` are idempotent state moves (`running` and `paused_provider`).
 */
export interface RunOutcomes {
  refuse(runId: string, reason: RefusalReason): Promise<void>;
  pause(runId: string): Promise<void>;
  resume(runId: string): Promise<void>;
  fail(runId: string, error: 'provider_unavailable' | 'stream_error'): Promise<void>;
}
