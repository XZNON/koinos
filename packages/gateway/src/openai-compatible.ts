import type { RouteConfig } from './config.js';

/**
 * Rewrites a chat-completions body for the provider (08 §5 step 3): drops the route's
 * `drop_params`, forces `stream_options.include_usage` on streams, and replaces `model` with the
 * provider's model. The caller's body is not mutated.
 */
export function prepareBody(
  route: Pick<RouteConfig, 'drop_params' | 'model' | 'request_extra'>,
  body: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...body };
  // Routing fields are the route's, never the caller's: they could reach another model (INV-28).
  for (const param of ['models', 'provider', 'route', 'transforms']) delete out[param];
  for (const param of route.drop_params) delete out[param];
  if (out.stream === true) {
    const existing =
      typeof out.stream_options === 'object' && out.stream_options !== null
        ? (out.stream_options as Record<string, unknown>)
        : {};
    out.stream_options = { ...existing, include_usage: true };
  }
  Object.assign(out, route.request_extra);
  out.model = route.model;
  return out;
}
