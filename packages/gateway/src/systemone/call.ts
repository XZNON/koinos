import type { SystemOneQuestion, SystemOneResponse } from '@koinos/contracts';
import type { Db } from '@koinos/db';
import { sql } from 'kysely';
import type { Breakers } from '../breaker.js';
import type { GatewayLogEntry } from '../chat-completions.js';
import type { ModelsConfig } from '../config.js';
import { GatewayError } from '../errors.js';
import { estimateSystemOneMicrousd } from '../estimate.js';
import { callCostMicrousd } from '../money.js';
import { resolveRoute, type ResolvedRoute } from '../routes.js';
import { reserve, settle, utcDay, type Ceilings } from '../spend.js';
import { adapterFor, ProviderFailure, type AdapterOutput } from './adapters/index.js';

export interface SystemOneCallDeps {
  db: Db;
  models: ModelsConfig;
  killSwitch: boolean;
  ceilings: Ceilings;
  /** The same per-provider breakers the chat path uses (08 §5). */
  breakers: Breakers;
  fetchImpl?: typeof fetch | undefined;
  now?: () => Date;
  log?: (entry: GatewayLogEntry, message: string) => void;
}

export interface SystemOneCallInput {
  workspaceId: string;
  route: string;
  questions: SystemOneQuestion[];
  signal?: AbortSignal | undefined;
}

type Attempt =
  | { ok: true; out: AdapterOutput; costMicrousd: number }
  | { ok: false; reason: 'unavailable' | 'rejected' | 'breaker' };

/**
 * One System One call (08 §5): kill switch, route and workspace checks, a workspace and global
 * reservation (no run), the breaker, the adapter under the route's `timeout_ms`, settlement. When
 * the primary is unavailable (breaker open, timeout, 429, 5xx, connect error) or refuses the
 * request (another 4xx), exactly one call goes to the route's `fallback`, whose own `fallback`
 * is never followed. Both failing is `provider_unavailable`.
 */
export async function runSystemOneCall(
  deps: SystemOneCallDeps,
  input: SystemOneCallInput,
): Promise<SystemOneResponse> {
  if (deps.killSwitch) throw new GatewayError('kill_switch', 'model access off');
  const primary = resolveRoute(deps.models, input.route);
  if (primary.route.kind !== 'systemone') throw new GatewayError('not_found', 'Unknown route');
  const exists = await sql`SELECT 1 FROM workspace WHERE id = ${input.workspaceId}`.execute(
    deps.db,
  );
  if (exists.rows.length === 0) throw new GatewayError('not_found', 'Unknown workspace');

  const started = Date.now();
  let cost = 0;
  const targets: ResolvedRoute[] = [primary];
  const fallbackName = primary.route.fallback;
  for (const [i, target] of targets.entries()) {
    const result = await attempt(deps, input, target, i > 0);
    if (result.ok) {
      cost += result.costMicrousd;
      return {
        route: target.name,
        model: target.route.model,
        fallback_used: i > 0,
        answers: result.out.answers,
        cost_microusd: cost,
        latency_ms: Date.now() - started,
      };
    }
    if (i === 0 && fallbackName && !input.signal?.aborted) {
      try {
        // The fallback's own fallback is never followed.
        targets.push(resolveRoute(deps.models, fallbackName));
      } catch {
        // A fallback whose provider has no key is not configured: nothing to try.
      }
    }
  }
  throw new GatewayError('provider_unavailable', 'The model provider is unavailable');
}

async function attempt(
  deps: SystemOneCallDeps,
  input: SystemOneCallInput,
  resolved: ResolvedRoute,
  fallbackUsed: boolean,
): Promise<Attempt> {
  const { route, providerName } = resolved;
  const estimate = estimateSystemOneMicrousd(route, input.questions);
  const reserved = await reserve(deps.db, {
    workspaceId: input.workspaceId,
    runId: null,
    estimateMicrousd: estimate,
    day: utcDay((deps.now ?? (() => new Date()))()),
    ceilings: deps.ceilings,
  });
  if (!reserved.ok) {
    throw new GatewayError('spend_ceiling_reached', 'The spend limit was reached', {
      scope: reserved.scope,
    });
  }
  const base: GatewayLogEntry = {
    route: resolved.name,
    provider: providerName,
    model: route.model,
    providerRequestId: null,
    status: 0,
    ms: 0,
    workspaceId: input.workspaceId,
    fallbackUsed,
    questions: input.questions.length,
  };
  const started = Date.now();
  let actual = 0;
  let outcome: Attempt;
  const gate = deps.breakers.acquire(providerName);
  if (!gate.allowed) {
    outcome = { ok: false, reason: 'breaker' };
  } else {
    // The timeout bounds the whole non-streaming call; the client's abort ends it too.
    const timeout = AbortSignal.timeout(route.timeout_ms ?? 5_000);
    const signal = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout;
    try {
      const out = await adapterFor(route)({
        resolved,
        questions: input.questions,
        signal,
        fetchImpl: deps.fetchImpl ?? fetch,
      });
      deps.breakers.success(providerName);
      // Usage gives the actual cost; missing usage settles at the estimate.
      actual = out.usage
        ? callCostMicrousd({
            price: route.price_usd_per_mtok,
            perCall: route.price_usd_per_call,
            ...out.usage,
          })
        : estimate;
      outcome = { ok: true, out, costMicrousd: actual };
      deps.log?.(
        {
          ...base,
          providerRequestId: out.requestId,
          status: out.status,
          ms: Date.now() - started,
          costMicrousd: actual,
          ...(out.usage
            ? {
                promptTokens: out.usage.promptTokens,
                completionTokens: out.usage.completionTokens,
              }
            : {}),
        },
        'gateway systemone',
      );
    } catch (err) {
      const failure = err instanceof ProviderFailure ? err : null;
      if (failure?.kind === 'unavailable' && !input.signal?.aborted) {
        deps.breakers.failure(providerName);
      } else {
        // A rejected request is not a provider failure; an abort is neither: free a half-open trial.
        deps.breakers.release(providerName, gate.trial);
      }
      deps.log?.(
        { ...base, status: failure?.status ?? 0, ms: Date.now() - started },
        'gateway systemone failed',
      );
      outcome = { ok: false, reason: failure?.kind ?? 'unavailable' };
    }
  }
  try {
    await settle(deps.db, reserved.reservation, actual);
  } catch {
    deps.log?.(base, 'gateway settle failed');
  }
  return outcome;
}
