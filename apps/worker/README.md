# @koinos/worker

The worker process: claims jobs of lane `worker` and runs them. It has no internet egress and no web server (12 §1).

- `src/env.ts`: zod-validated environment (`DATABASE_URL`, `KOINOS_WORKER_CONCURRENCY`, `LOG_LEVEL`). A bad value fails the boot and is never printed.
- `src/loop.ts`: each iteration writes the heartbeat, claims up to the concurrency, runs the handler of each job and then `complete`s or `fail`s it (fenced by `attempts`, so a stale result is dropped). Idle iterations wait `pollMs` (default 1 s, capped at 4 s).
- `src/handlers/index.ts`: append-only registry of `JobKind` to handler. `noop` is the liveness check. A claimed job with no handler is failed.
- `src/heartbeat.ts`: writes `os.tmpdir()/koinos-worker.hb` (`/tmp/koinos-worker.hb` in the container). Compose treats the worker as healthy if it changed within 60 s: `src/healthcheck.ts` (`node dist/healthcheck.js --heartbeat <path> <maxAgeSeconds>`) exits 0 when fresh, else 1.
- `src/main.ts`: SIGINT and SIGTERM stop the loop after the current iteration and close the pool.

Run: `pnpm --filter @koinos/worker dev` (reads `.env`). Handlers must be idempotent: a job can run again after a crash (INV-24).

## Container and egress lock (S1c)

- `ops/worker.Dockerfile` builds the worker with OpenCode 2.0.23 at `/usr/local/bin/opencode`. 2.0.23 is published on npm as `@opencode/cli-linux-x64` (no GitHub release asset exists); the build fetches that tarball and fails unless it matches `OPENCODE_SHA256`. Only linux/amd64 is pinned.
- Local stack: `docker compose -f ops/compose.yaml -f ops/compose.local.yaml [-f ops/compose.fake-provider.yaml] up -d --build postgres web worker`, then once `docker compose ... run --rm --no-deps web node dist/cli/main.js migrate`. Set `KOINOS_DOMAIN` to any value. The real provider needs `SUBQ_API_KEY` in your shell; compose passes it to `web` by name only.
- `pnpm smoke:egress -- --local` (the plain command uses `ops/compose.yaml` alone, the deploy gate) runs `dist/smoke-egress.js` in the worker container: outside hosts blocked, web reachable, uid isolation of `/proc/*/environ`, the allowlisted run environment, and a real `opencode serve` that another slot's uid cannot call (401) or read (`EACCES`). `pnpm smoke:egress -- --turn` (fake-provider overlay) also drives OpenCode through Code Mode and checks the G7 rows.
- A run is two processes (#126, 08 §3): `opencode serve --hostname 127.0.0.1 --port 0` (the port is the one the server prints) and, after `GET /api/mcp` reports the `koinos` MCP server `connected`, `opencode run --server <url>`. OpenCode 2.0.23 otherwise sent its first model request before the tools were registered. The server takes `OPENCODE_SERVER_PASSWORD`, the client `OPENCODE_PASSWORD` (the client's own error message names that variable); the value is random per run, only ever in those two environments, and a stop is confirmed only when both processes have exited. The run directory and the slot are released after both are gone. The fake OpenCode in `packages/testkit` speaks `serve` and `run --server` and fails the client unless the server reports the tools connected.
- OpenCode 2.0.23 starts and answers with no egress and no offline flags: it needs no model catalogue or package download under the lock, so the 08 §3 allowlist is unchanged.
- Browser check: `KOINOS_E2E_URL=http://localhost:8080 KOINOS_E2E_AGENT_INVITE_URL=<invite-admin link> pnpm exec playwright test -c e2e agent-turn`.
- Attempts (S7a): `run.start` confirms a stop when the exit of a run whose attempt is `stopping` arrives (`confirmAttemptStop`); `run.watchdog` reschedules itself for the wall clock left (paused time excluded) and retries the confirmation of a `stopping` or `unresolved` attempt every 30 s; `onStopUnconfirmed` marks the attempt `unresolved`. The start-up sweep ends every live run `failed(worker_restart)`, and the attempt effect follows 05 (a stopping attempt ends `stopped`, evidence `worker_restart`). The supervisor keeps only the last 8 KB of assistant text in memory (OpenCode's `{type:'text', part:{text}}` event; the shape is not pinned by the repo and the fake emits the same) and returns it only for a non-clean exit. The fake OpenCode takes `[fake:say=<text>]` and `[fake:checkpoint=<json>]`.

## Judgments (S12a)

`handlers/judgment-evaluate.ts` runs `judgment.evaluate` through core's `evaluateJudgment`. `judgments/systemone-client.ts` implements the `SystemOneClient` port over `POST $KOINOS_INTERNAL_URL/gateway/v1/systemone` with `KOINOS_SERVICE_TOKEN` (10 s timeout; it logs no body and never the token). The token is read by the worker only and is never in the OpenCode child environment (INV-27).

`attempt.lease_expiry` (S11b): `handlers/attempt-lease-expiry.ts` calls `expireLease` with the claim, so a renewed lease re-arms the job through `deferClaimed` and the loop's `complete` no-ops.
