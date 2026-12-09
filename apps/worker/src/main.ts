import { createDb } from '@koinos/db';
import { loadEnv } from './env.js';
import { runLoop } from './loop.js';

const env = loadEnv();
const handle = createDb(env.DATABASE_URL);
const { db } = handle;
const controller = new AbortController();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    controller.abort();
  });
}

console.log('worker started');
await runLoop({
  db,
  signal: controller.signal,
  concurrency: env.KOINOS_WORKER_CONCURRENCY,
  onError: (message) => {
    console.error(`worker iteration failed: ${message}`);
  },
});
await handle.destroy();
console.log('worker stopped');
