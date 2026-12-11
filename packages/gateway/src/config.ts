import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';

const Price = z.object({
  input: z.number().nonnegative(),
  output: z.number().nonnegative(),
  cached_input: z.number().nonnegative().optional(),
});

const Provider = z.object({
  kind: z.literal('openai_compatible'),
  base_url_env: z.string().min(1),
  base_url_default: z.string().url().optional(),
  api_key_env: z.string().min(1),
  systemone: z.boolean().default(false),
});

const RouteShape = z.object({
  kind: z.enum(['chat', 'systemone']),
  provider: z.string().min(1),
  model: z.string().min(1),
  context_window: z.number().int().positive().optional(),
  max_output_tokens: z.number().int().positive().optional(),
  context_tokens: z.number().int().positive().optional(),
  drop_params: z.array(z.string()).default([]),
  timeout_ms: z.number().int().positive().optional(),
  // Either a per-token price or a flat per-call price is required (ruling 2 on #23).
  price_usd_per_mtok: Price.optional(),
  price_usd_per_call: z.number().nonnegative().optional(),
  /** Extra request fields the provider needs, e.g. upstream pinning; merged into the body. */
  request_extra: z.record(z.string(), z.unknown()).optional(),
  /** A person may choose this route for an agent role (D24, 08 section 5); `chat` routes only, default false. */
  selectable: z.boolean().default(false),
  /** A route to use when this one is unavailable (08 §5). */
  fallback: z.string().min(1).optional(),
  /** How a System One route talks to its provider (default `chat_json`; 08 §5). */
  systemone_adapter: z.enum(['chat_json', 'subq']).optional(),
});
const Route = RouteShape.refine(
  (r) => r.price_usd_per_mtok !== undefined || r.price_usd_per_call !== undefined,
  { message: 'price_usd_per_mtok or price_usd_per_call is required', path: ['price_usd_per_mtok'] },
)
  .refine((r) => r.kind !== 'systemone' || r.timeout_ms !== undefined, {
    message: 'a systemone route requires timeout_ms',
    path: ['timeout_ms'],
  })
  .refine((r) => r.kind === 'chat' || !r.selectable, {
    message: 'selectable applies to chat routes only',
    path: ['selectable'],
  })
  .refine((r) => r.kind === 'systemone' || r.systemone_adapter === undefined, {
    message: 'systemone_adapter applies to systemone routes only',
    path: ['systemone_adapter'],
  });

/** `config/models.yaml` (08 §5). A price is required (orchestrator ruling 15 on #7). */
export const ModelsFile = z.object({
  providers: z.record(z.string(), Provider),
  routes: z.record(z.string(), Route),
});
export type ModelsFile = z.infer<typeof ModelsFile>;
export type RouteConfig = z.infer<typeof RouteShape>;

export interface ResolvedProvider {
  baseUrl: string;
  apiKey: string;
}

export interface ModelsConfig {
  file: ModelsFile;
  providers: Map<string, ResolvedProvider>;
}

/**
 * The routes a deployment uses: `turns.default`, every agent `model_route`, and the System One
 * routes that are nobody's fallback. Only their providers need keys (12 �2 "per route in use").
 */
export function routesInUse(file: ModelsFile, agentRoutes: readonly string[]): string[] {
  const fallbacks = new Set(
    Object.values(file.routes).flatMap((r) => (r.fallback ? [r.fallback] : [])),
  );
  const primaries = Object.entries(file.routes)
    .filter(([name, r]) => r.kind === 'systemone' && !fallbacks.has(name))
    .map(([name]) => name);
  return [...new Set(['turns.default', ...agentRoutes, ...primaries])].filter(
    (name) => name in file.routes,
  );
}

/**
 * Validates the file and resolves the providers of the routes in use (default: every route) from
 * the environment. Boot fails when a route names an unknown provider or fallback, or a provider
 * in use has no key; the message names the variable, never a value.
 */
export function parseModelsConfig(
  text: string,
  env: Record<string, string | undefined> = process.env,
  options: { inUse?: (file: ModelsFile) => readonly string[] } = {},
): ModelsConfig {
  const parsed = ModelsFile.safeParse(parse(text));
  if (!parsed.success) {
    const where = [...new Set(parsed.error.issues.map((i) => i.path.join('.')))];
    throw new Error(`Invalid models config: ${where.join(', ')}`);
  }
  const file = parsed.data;
  const providers = new Map<string, ResolvedProvider>();
  for (const [name, route] of Object.entries(file.routes)) {
    if (!file.providers[route.provider]) throw new Error(`Route ${name} names an unknown provider`);
    if (route.fallback && !file.routes[route.fallback]) {
      throw new Error(`Route ${name} names an unknown fallback`);
    }
    if (
      route.kind === 'systemone' &&
      route.fallback &&
      file.routes[route.fallback]?.kind !== 'systemone'
    ) {
      throw new Error(`Route ${name} names a fallback that is not a systemone route`);
    }
  }
  const used = options.inUse ? options.inUse(file) : Object.keys(file.routes);
  for (const name of used) {
    const route = file.routes[name];
    const provider = route ? file.providers[route.provider] : undefined;
    if (!route || !provider || providers.has(route.provider)) continue;
    const apiKey = env[provider.api_key_env];
    if (!apiKey) throw new Error(`Missing environment variable ${provider.api_key_env}`);
    const baseUrl = env[provider.base_url_env] ?? provider.base_url_default;
    if (!baseUrl) throw new Error(`Missing environment variable ${provider.base_url_env}`);
    providers.set(route.provider, { baseUrl: baseUrl.replace(/\/+$/, ''), apiKey });
  }
  // The fallback of a route in use is optional: its provider is resolved when its key is set, and a
  // call that wants it finds none configured (08 section 5, "exactly one call goes to the fallback").
  for (const name of used) {
    const fallback = file.routes[name]?.fallback;
    const route = fallback ? file.routes[fallback] : undefined;
    const provider = route ? file.providers[route.provider] : undefined;
    if (!route || !provider || providers.has(route.provider)) continue;
    const apiKey = env[provider.api_key_env];
    const baseUrl = env[provider.base_url_env] ?? provider.base_url_default;
    if (apiKey && baseUrl) {
      providers.set(route.provider, { baseUrl: baseUrl.replace(/\/+$/, ''), apiKey });
    }
  }
  return { file, providers };
}

export function loadModelsConfig(
  path: string,
  env: Record<string, string | undefined> = process.env,
  options: { inUse?: (file: ModelsFile) => readonly string[] } = {},
): ModelsConfig {
  return parseModelsConfig(readFileSync(path, 'utf8'), env, options);
}
