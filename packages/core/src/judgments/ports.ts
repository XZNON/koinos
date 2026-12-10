import type { SystemOneRequest, SystemOneResponse } from '@koinos/contracts';

/** Why a System One call produced nothing (08 §5, the 06 envelope codes the worker maps). */
export type SystemOneFailure =
  'kill_switch' | 'spend_ceiling_reached' | 'provider_unavailable' | 'other';

export type SystemOneResult = SystemOneResponse | { error: SystemOneFailure };

/** The worker implements this over HTTP with the service token; core does no network I/O (02). */
export interface SystemOneClient {
  ask(request: SystemOneRequest): Promise<SystemOneResult>;
}

export const isFailure = (r: SystemOneResult): r is { error: SystemOneFailure } => 'error' in r;
