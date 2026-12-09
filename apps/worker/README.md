# @koinos/worker

The worker process: claims jobs of lane `worker` and runs them. It has no internet egress and no web server (12 §1).

- `src/env.ts`: zod-validated environment (`DATABASE_URL`, `KOINOS_WORKER_CONCURRENCY`, `LOG_LEVEL`). A bad value fails the boot and is never printed.
- `src/loop.ts`: each iteration writes the heartbeat, claims up to the concurrency, runs the handler of each job and then `complete`s or `fail`s it (fenced by `attempts`, so a stale result is dropped). Idle iterations wait `pollMs` (default 1 s, capped at 4 s).
- `src/handlers/index.ts`: append-only registry of `JobKind` to handler. `noop` is the liveness check. A claimed job with no handler is failed.
- `src/heartbeat.ts`: writes `os.tmpdir()/koinos-worker.hb` (`/tmp/koinos-worker.hb` in the container). Compose treats the worker as healthy if it changed within 60 s.
- `src/main.ts`: SIGINT and SIGTERM stop the loop after the current iteration and close the pool.

Run: `pnpm --filter @koinos/worker dev` (reads `.env`). Handlers must be idempotent: a job can run again after a crash (INV-24).
