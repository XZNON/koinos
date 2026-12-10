import type { ModelsConfig, ResolvedProvider, RouteConfig } from './config.js';
import { GatewayError } from './errors.js';

export interface ResolvedRoute {
  name: string;
  route: RouteConfig;
  provider: ResolvedProvider;
  providerName: string;
}

/**
 * Resolves the route a run may use (08 §5). Callers name a route, never a provider; for a run
 * token the route is the run's pinned `model_route`, and any other `model` value is `forbidden`
 * before a provider is contacted (INV-28).
 */
export function resolveRunRoute(
  config: ModelsConfig,
  requestedModel: unknown,
  pinnedRoute: string,
): ResolvedRoute {
  if (requestedModel !== pinnedRoute) {
    throw new GatewayError('forbidden', 'This run may not use that model');
  }
  return resolveRoute(config, pinnedRoute);
}

export function resolveRoute(config: ModelsConfig, name: string): ResolvedRoute {
  const route = config.file.routes[name];
  const provider = route ? config.providers.get(route.provider) : undefined;
  if (!route || !provider) throw new GatewayError('not_found', 'Unknown route');
  return { name, route, provider, providerName: route.provider };
}
