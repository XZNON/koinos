import { fileURLToPath } from 'node:url';
import { usdToMicrousd } from '@koinos/gateway';
import { z } from 'zod';

/** `config/models.yaml` of the repository and of the image (`src/` and `dist/` sit at the same depth). */
const DEFAULT_MODELS_CONFIG = fileURLToPath(
  new URL('../../../config/models.yaml', import.meta.url),
);

const Boolish = z.enum(['true', 'false']).transform((v) => v === 'true');

/** An exact decimal USD amount (at most 6 decimals), kept as micro-USD. */
const Usd = (fallback: string): z.ZodType<number, z.ZodTypeDef, string | undefined> =>
  z
    .string()
    .default(fallback)
    .refine((v) => /^\d+(\.\d{1,6})?$/.test(v))
    .transform(usdToMicrousd);

const EnvSchema = z.object({
  DATABASE_URL: z.string().min(1),
  KOINOS_PUBLIC_URL: z.string().url(),
  KOINOS_SERVICE_TOKEN: z.string().min(1),
  KOINOS_COOKIE_SECURE: Boolish.default('true'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  // Proxies in front of web whose X-Forwarded-For entries are trusted: 1 behind Caddy, 2 behind
  // cloudflared and Caddy (12 section 2). 0 ignores the header.
  KOINOS_TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  KOINOS_MODELS_CONFIG: z.string().min(1).default(DEFAULT_MODELS_CONFIG),
  KOINOS_WORKSPACE_DAILY_CEILING_USD: Usd('5'),
  KOINOS_GLOBAL_DAILY_CEILING_USD: Usd('25'),
  KOINOS_RUN_BUDGET_USD: Usd('0.50'),
  KOINOS_KILL_SWITCH: Boolish.default('false'),
  // Demo mode (INV-29): personas, setup and faults answer 404 unless true.
  KOINOS_DEMO_MODE_ALLOWED: Boolish.default('false'),
  // Unset: Forge is off, so every Bearer request and /forge/* answer 404 (12 §2).
  FORGE_APP_ID: z.string().min(1).optional(),
  FORGE_JWKS_URL: z
    .string()
    .url()
    .default('https://forge.cdn.prod.atlassian-dev.net/.well-known/jwks.json'),
});

export interface WebEnv {
  databaseUrl: string;
  /** The origin the browser uses; the CSRF `Origin` check compares against it (06 pipeline step 2). */
  publicOrigin: string;
  serviceToken: string;
  cookieSecure: boolean;
  logLevel: string;
  port: number;
  /** Trusted proxy hops for the client address (rate-limit keys); see `KOINOS_TRUST_PROXY_HOPS`. */
  trustProxyHops: number;
  modelsConfigPath: string;
  /** Daily ceilings and the per-run budget, in micro-USD (DN-12). */
  workspaceCeilingMicrousd: number;
  globalCeilingMicrousd: number;
  runBudgetMicrousd: number;
  /** `KOINOS_KILL_SWITCH=true` refuses every model call (INV-28). */
  killSwitch: boolean;
  /** `KOINOS_DEMO_MODE_ALLOWED=true` lets a workspace admin set up and use demo mode (INV-29). */
  demoModeAllowed: boolean;
  forgeAppId: string | undefined;
  forgeJwksUrl: string;
}

/**
 * Parses the process environment at boot (12 §2). A missing or malformed variable fails with its
 * name only; values are never printed.
 */
export function parseEnv(source: Record<string, string | undefined>): WebEnv {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    const names = [...new Set(result.error.issues.map((i) => String(i.path[0])))];
    throw new Error(`Invalid environment: ${names.join(', ')}`);
  }
  const e = result.data;
  return {
    databaseUrl: e.DATABASE_URL,
    publicOrigin: new URL(e.KOINOS_PUBLIC_URL).origin,
    serviceToken: e.KOINOS_SERVICE_TOKEN,
    cookieSecure: e.KOINOS_COOKIE_SECURE,
    logLevel: e.LOG_LEVEL,
    port: e.PORT,
    trustProxyHops: e.KOINOS_TRUST_PROXY_HOPS,
    modelsConfigPath: e.KOINOS_MODELS_CONFIG,
    workspaceCeilingMicrousd: e.KOINOS_WORKSPACE_DAILY_CEILING_USD,
    globalCeilingMicrousd: e.KOINOS_GLOBAL_DAILY_CEILING_USD,
    runBudgetMicrousd: e.KOINOS_RUN_BUDGET_USD,
    killSwitch: e.KOINOS_KILL_SWITCH,
    demoModeAllowed: e.KOINOS_DEMO_MODE_ALLOWED,
    forgeAppId: e.FORGE_APP_ID,
    forgeJwksUrl: e.FORGE_JWKS_URL,
  };
}
