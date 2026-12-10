import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/** `config/models.yaml` of the repository and of the image (`src/` and `dist/` sit at the same depth). */
const DEFAULT_MODELS_CONFIG = fileURLToPath(
  new URL('../../../config/models.yaml', import.meta.url),
);

const Boolish = z.enum(['true', 'false']).transform((v) => v === 'true');

const EnvSchema = z.object({
  DATABASE_URL: z.string().min(1),
  KOINOS_PUBLIC_URL: z.string().url(),
  KOINOS_SERVICE_TOKEN: z.string().min(1),
  KOINOS_COOKIE_SECURE: Boolish.default('true'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  KOINOS_MODELS_CONFIG: z.string().min(1).default(DEFAULT_MODELS_CONFIG),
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
  modelsConfigPath: string;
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
    modelsConfigPath: e.KOINOS_MODELS_CONFIG,
    forgeAppId: e.FORGE_APP_ID,
    forgeJwksUrl: e.FORGE_JWKS_URL,
  };
}
