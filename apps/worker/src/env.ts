import { z } from 'zod';

/** Worker environment (12 §2). A failure names the variables, never their values. */
const Env = z.object({
  DATABASE_URL: z.string().min(1),
  KOINOS_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(4),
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
