import type { RouteConfig } from './config.js';
import { callCostMicrousd } from './money.js';

/** Used when neither the request nor the route bounds the completion. */
const DEFAULT_MAX_OUTPUT_TOKENS = 4096;

/** Prompt size for the estimate: the length of `JSON.stringify({messages, tools})` (08 §5). */
export function promptChars(body: Record<string, unknown>): number {
  return JSON.stringify({ messages: body.messages, tools: body.tools }).length;
}

/**
 * Upper-bound cost of a call, reserved before the provider is contacted (08 §5 step 4):
 * `ceil(chars / 4)` input tokens plus `max_tokens` (or the route's maximum) output tokens.
 */
export function estimateMicrousd(
  route: Pick<RouteConfig, 'max_output_tokens' | 'price_usd_per_mtok' | 'price_usd_per_call'>,
  body: Record<string, unknown>,
): number {
  const requested = body.max_tokens ?? body.max_completion_tokens;
  const maxTokens =
    typeof requested === 'number' && requested > 0
      ? Math.floor(requested)
      : (route.max_output_tokens ?? DEFAULT_MAX_OUTPUT_TOKENS);
  return callCostMicrousd({
    price: route.price_usd_per_mtok,
    perCall: route.price_usd_per_call,
    promptTokens: Math.ceil(promptChars(body) / 4),
    completionTokens: maxTokens,
  });
}

/**
 * Upper-bound cost of a System One call (08 §5 step 4): `ceil(chars / 4)` input tokens, where
 * chars is `JSON.stringify(questions).length`, plus the route's `max_output_tokens`; a per-call
 * price is flat.
 */
export function estimateSystemOneMicrousd(
  route: Pick<RouteConfig, 'max_output_tokens' | 'price_usd_per_mtok' | 'price_usd_per_call'>,
  questions: unknown,
): number {
  return callCostMicrousd({
    price: route.price_usd_per_mtok,
    perCall: route.price_usd_per_call,
    promptTokens: Math.ceil(JSON.stringify(questions).length / 4),
    completionTokens: route.max_output_tokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
  });
}
