import type { Db } from '@koinos/db';
import {
  forwardChatCompletion,
  type GatewayLogEntry,
  type UpstreamResponse,
} from './chat-completions.js';
import type { Breakers } from './breaker.js';
import type { ModelsConfig } from './config.js';
import { GatewayError } from './errors.js';
import { estimateMicrousd } from './estimate.js';
import { callCostMicrousd } from './money.js';
import type { RunOutcomes } from './outcomes.js';
import { withPause, type PauseOptions } from './pause.js';
import { resolveRunRoute } from './routes.js';
import { reserve, settle, utcDay, type Ceilings, type Reservation } from './spend.js';
import { tapUsage, type Usage } from './usage.js';

export interface GatewayCallDeps {
  db: Db;
  models: ModelsConfig;
  outcomes: RunOutcomes;
  killSwitch: boolean;
  ceilings: Ceilings;
  /** Per-provider circuit breakers, shared by every call of the process. */
  breakers: Breakers;
  pause?: PauseOptions | undefined;
  fetchImpl?: typeof fetch | undefined;
  now?: () => Date;
  log?: (entry: GatewayLogEntry, message: string) => void;
}

export interface RunCallInput {
  runId: string;
  workspaceId: string;
  /** The run's pinned `model_route`. */
  pinnedRoute: string;
  body: Record<string, unknown>;
  signal?: AbortSignal | undefined;
}

/**
 * One model call of a run (08 §5): kill switch, route, estimate, reservation committed, provider,
 * settlement. A refusal ends the run (token revoked) before the error is thrown, so a retry by the
 * client gets 401 and never a second reservation (INV-28, INV-30).
 */
export async function runChatCall(
  deps: GatewayCallDeps,
  input: RunCallInput,
): Promise<UpstreamResponse> {
  const { runId } = input;
  if (deps.killSwitch) {
    await deps.outcomes.refuse(runId, 'kill_switch');
    throw new GatewayError('kill_switch', 'model access off');
  }
  const resolved = resolveRunRoute(deps.models, input.body.model, input.pinnedRoute);
  const estimate = estimateMicrousd(resolved.route, input.body);
  const reserved = await reserve(deps.db, {
    workspaceId: input.workspaceId,
    runId,
    estimateMicrousd: estimate,
    day: utcDay((deps.now ?? (() => new Date()))()),
    ceilings: deps.ceilings,
  });
  if (!reserved.ok) {
    await deps.outcomes.refuse(runId, reserved.scope);
    throw new GatewayError('spend_ceiling_reached', 'The spend limit was reached', {
      scope: reserved.scope,
    });
  }
  const reservation: Reservation = reserved.reservation;
  const base: GatewayLogEntry = {
    route: resolved.name,
    provider: resolved.providerName,
    model: resolved.route.model,
    providerRequestId: null,
    status: 0,
    ms: 0,
    runId,
  };
  let settled = false;
  /** Settles once: actual 0 before the first byte, the cost from usage, else the estimate. */
  const settleOnce = async (usage: Usage | null, ran: boolean): Promise<void> => {
    if (settled) return;
    settled = true;
    let actual = estimate;
    if (!ran) actual = 0;
    else if (usage) {
      actual = callCostMicrousd({
        price: resolved.route.price_usd_per_mtok,
        perCall: resolved.route.price_usd_per_call,
        ...usage,
      });
    }
    try {
      await settle(deps.db, reservation, actual);
    } catch {
      deps.log?.(base, 'gateway settle failed');
      return;
    }
    deps.log?.(
      {
        ...base,
        status: 200,
        costMicrousd: actual,
        ...(usage
          ? { promptTokens: usage.promptTokens, completionTokens: usage.completionTokens }
          : {}),
      },
      'gateway settled',
    );
  };
  const provider = resolved.providerName;
  const attempt = async (): Promise<UpstreamResponse> => {
    // An open breaker fails fast with no provider request; it still pauses the run (08 §5).
    const gate = deps.breakers.acquire(provider);
    if (!gate.allowed) {
      throw new GatewayError('provider_unavailable', 'The model provider is unavailable');
    }
    try {
      const out = await forwardChatCompletion({
        resolved,
        body: input.body,
        runId,
        ...(input.signal ? { signal: input.signal } : {}),
        ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
        ...(deps.log ? { log: (e) => deps.log?.(e, 'gateway call') } : {}),
      });
      deps.breakers.success(provider);
      return out;
    } catch (err) {
      if (
        err instanceof GatewayError &&
        err.code === 'provider_unavailable' &&
        !input.signal?.aborted
      ) {
        deps.breakers.failure(provider);
      } else {
        // An abort or another error is neither success nor failure: free a half-open trial.
        deps.breakers.release(provider, gate.trial);
      }
      throw err;
    }
  };
  let upstream: UpstreamResponse;
  let paused = false;
  try {
    upstream = await withPause({
      ...deps.pause,
      attempt,
      signal: input.signal,
      onPause: async () => {
        paused = true;
        await deps.outcomes.pause(runId);
      },
      onResume: async () => {
        await deps.outcomes.resume(runId);
        paused = false;
      },
    });
  } catch (err) {
    await settleOnce(null, false);
    // Every exit of a pause other than resume ends the run: the pause is excluded from the wall
    // clock, so a run left paused would never be stopped (08 §5; an abort fails it too).
    if (paused) await deps.outcomes.fail(runId, 'provider_unavailable');
    throw err;
  }
  return {
    ...upstream,
    body: tapUsage(
      upstream.body,
      upstream.contentType,
      (usage) => settleOnce(usage, true),
      async () => {
        // The provider broke after streaming began (08 §5): the run ends, there is no pause.
        if (input.signal?.aborted) return;
        await settleOnce(null, true);
        await deps.outcomes.fail(runId, 'stream_error');
      },
    ),
  };
}
