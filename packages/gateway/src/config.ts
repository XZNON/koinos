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

const Route = z.object({
  kind: z.enum(['chat', 'systemone']),
  provider: z.string().min(1),
  model: z.string().min(1),
  context_window: z.number().int().positive().optional(),
  max_output_tokens: z.number().int().positive().optional(),
  context_tokens: z.number().int().positive().optional(),
  drop_params: z.array(z.string()).default([]),
  timeout_ms: z.number().int().positive().optional(),
  price_usd_per_mtok: Price,
});

/** `config/models.yaml` (08 §5). Price fields are required (orchestrator ruling 15 on #7). */
export const ModelsFile = z.object({
  providers: z.record(z.string(), Provider),
  routes: z.record(z.string(), Route),
});
export type ModelsFile = z.infer<typeof ModelsFile>;
export type RouteConfig = z.infer<typeof Route>;

export interface ResolvedProvider {
  baseUrl: string;
  apiKey: string;
}

export interface ModelsConfig {
  file: ModelsFile;
  providers: Map<string, ResolvedProvider>;
}

/**
 * Validates the file and resolves every provider a route uses from the environment. Boot fails
 * when a route names an unknown provider or its key variable is unset; the message names the
 * variable, never a value.
 */
export function parseModelsConfig(
  text: string,
  env: Record<string, string | undefined> = process.env,
): ModelsConfig {
  const parsed = ModelsFile.safeParse(parse(text));
  if (!parsed.success) {
    const where = [...new Set(parsed.error.issues.map((i) => i.path.join('.')))];
    throw new Error(`Invalid models config: ${where.join(', ')}`);
  }
  const file = parsed.data;
  const providers = new Map<string, ResolvedProvider>();
  for (const [name, route] of Object.entries(file.routes)) {
    const provider = file.providers[route.provider];
    if (!provider) throw new Error(`Route ${name} names an unknown provider`);
    if (providers.has(route.provider)) continue;
    const apiKey = env[provider.api_key_env];
    if (!apiKey) throw new Error(`Missing environment variable ${provider.api_key_env}`);
    const baseUrl = env[provider.base_url_env] ?? provider.base_url_default;
    if (!baseUrl) throw new Error(`Missing environment variable ${provider.base_url_env}`);
    providers.set(route.provider, { baseUrl: baseUrl.replace(/\/+$/, ''), apiKey });
  }
  return { file, providers };
}

export function loadModelsConfig(
  path: string,
  env: Record<string, string | undefined> = process.env,
): ModelsConfig {
  return parseModelsConfig(readFileSync(path, 'utf8'), env);
}
