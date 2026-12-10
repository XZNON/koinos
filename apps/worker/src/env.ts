import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/** `config/models.yaml` of the repository and of the image (`src/` and `dist/` sit at the same depth). */
const DEFAULT_MODELS_CONFIG = fileURLToPath(
  new URL('../../../config/models.yaml', import.meta.url),
);

/** Worker environment (12 §2). A failure names the variables, never their values. */
const Env = z.object({
  DATABASE_URL: z.string().min(1),
  KOINOS_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(4),
  OPENCODE_BIN: z.string().min(1).default('/usr/local/bin/opencode'),
  KOINOS_RUN_WALL_CLOCK_SECONDS: z.coerce.number().int().min(1).default(600),
  // Route limits (context_window, max_output_tokens, context_tokens) come from the same file as web (ruling 3).
  KOINOS_MODELS_CONFIG: z.string().min(1).default(DEFAULT_MODELS_CONFIG),
  // web on the internal network; the run URLs derive from it (08 §3).
  KOINOS_INTERNAL_URL: z.string().url().default('http://web:3000'),
  // New runs get this budget when the worker ends a run and starts the next (08 �3); same value as web.
  KOINOS_RUN_BUDGET_USD: z
    .string()
    .regex(/^\d+(\.\d{1,6})?$/)
    .default('0.50')
    // Exact decimal to micro-USD, no floats (the worker does not import the gateway, 02).
    .transform((v) => {
      const [whole = '0', frac = ''] = v.split('.');
      return Number(whole) * 1_000_000 + Number(frac.padEnd(6, '0'));
    }),
  // Calls /gateway/v1/systemone (08 §5); the worker's only secret besides DATABASE_URL (12 §2).
  KOINOS_SERVICE_TOKEN: z.string().min(1),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
});
export type WorkerEnv = z.infer<typeof Env>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): WorkerEnv {
  const parsed = Env.safeParse(source);
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((i) => i.path.join('.')))];
    throw new Error(`Invalid worker environment: ${names.join(', ')}`);
  }
  return parsed.data;
}
