# @koinos/web

The web process: the Fastify server (`src/main.ts`, `pnpm dev`) and the operator CLI.

## Operator CLI (`koinos`, 12 §4)

`pnpm --filter @koinos/web koinos <command>` in development (reads `.env`); `koinos <command>` in the `web` image.

| Command                                             | Does                                                                                                                                          |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `migrate`                                           | Applies pending migrations under the advisory lock; prints the applied list                                                                   |
| `create-workspace --name <n>`                       | Creates a standalone workspace (DN-2) and its `system` principal "Koinos"; prints the workspace ID                                            |
| `invite-admin --workspace <id> --email <e>`         | Prints `<KOINOS_PUBLIC_URL>/invite#<token>`, valid 7 days. The invitation makes its accepter a workspace admin. Only the token hash is stored |
| `workspaces`                                        | ID, origin, demo flag, installation, site, created, revoked                                                                                   |
| `workspace purge --workspace <id> --confirm <name>` | Deletes a workspace whose installation was revoked at least 30 days ago, in one transaction                                                   |
| `restore-fixup`                                     | After a restore: `dispatching` actions to `unknown`, live runs failed, claimed jobs requeued (12 §5)                                          |

Links and IDs go to stdout only, never to a logger (12 §4). The link is shown once; run the command again for a new one. Exit code is non-zero on any failure. Needs `DATABASE_URL`, and `KOINOS_PUBLIC_URL` for `invite-admin`.

## Server

`pnpm dev` runs the server on `PORT` (3000) with `.env`; the UI dev server proxies `/api` to it, and `KOINOS_PUBLIC_URL` must be the origin the browser uses (`http://localhost:5173` in dev) because the CSRF check compares `Origin` to it. Boot fails naming any missing variable, never its value. `KOINOS_TRUST_PROXY_HOPS` (default 0) sets how many proxies' `X-Forwarded-For` entries key the per-IP rate limits (1 behind Caddy, 2 behind cloudflared and Caddy); the web image has `koinos` on PATH.

- Routes live in `src/routes/*.ts`, registered in `src/routes/index.ts` (append-only) under `/api/v1`; `/healthz` and `/readyz` sit outside it. Each route declares `config: { auth: 'cookie' | 'fit' | 'either' | 'public' }`.
- `src/plugins/auth.ts` runs the 06 pipeline steps 1 to 4: authenticate (401), CSRF on mutating methods (`X-Koinos-Csrf: 1` and matching `Origin`), actor, rate limit. `cookie` is implemented; the `fit` authenticator slot is filled from S3a.
- Places routes (`houses`, `rooms`, `members`, `principals`, `presence`) hide anything the actor cannot read behind the same `404`. Presence is an in-memory `PresenceStore` per server instance (30 s window), never persisted.
- Rate limits use `@fastify/rate-limit` (in-memory store) from the auth plugin's `preValidation` hook (after auth and CSRF, before validation): 10 per minute per IP and per email on `/auth/sign-in` and `/invitations/*`, 300 per minute per principal elsewhere.
- Sessions: 32 random bytes, only the SHA-256 stored, 30-day sliding expiry, cookie `koinos_session`.
- The built SPA in `apps/ui/dist/standalone` is served with an `index.html` fallback when it exists.
- Logs carry the route pattern, never the raw URL, and never bodies.

Forge (S3a): `src/auth/fit.ts` verifies a Forge Invocation Token with `jose`; `src/forge/` holds the FIT authenticators and the in-memory token cache (09 §2.4); `src/routes/forge.ts` serves `/forge/v1/*`. Set `FORGE_APP_ID` to turn Forge on; unset, every Bearer request and `/forge/*` answer 404. In dev web must listen on 127.0.0.1 or 0.0.0.0 for the tunnel (it listens on 0.0.0.0).

S3c: `POST /account-links` (FIT only; a cookie is 401) and `GET /jira/issues/:key` (`either`: FIT reads under the viewer's user token, a cookie gets `available: false`; no connector or installation is 422, a Jira failure is 503, a hidden issue is 404). `buildServer({ connectors })` takes the registry built in `main.ts`; the default is empty (C-4). Account-link accept goes through `/invitations/accept` (kind dispatch in core).

S6b: `POST /actions/:id/confirm`, `/check-again` (the request's own Forge user token only; a cookie is `403 forge_invocation_required` before any claim) and `/send-again`. `src/jobs/loop.ts` is the `web` job lane (`claim`, retry `10 s x 2^attempts`, `max_attempts` 5) with handlers for `action.reconcile` (cached user token, else the system token, else `no_credential`; the next job of the chain is scheduled while the action is `unknown`) and `action.dispatch_timeout`. `main.ts` captures `processStartedAt` first, shares one `TokenCache` between the server and the loop, runs `sweepDispatching` before `listen`, and stops the loop in `stop`. The cache also keeps each installation's `apiBaseUrl` (not a secret) for background reconcile.

People (S2b): `POST|GET /invitations`, `DELETE /invitations/:id` (member and `password_reset`; `link` only in the 201), `GET /home`, `GET /notifications`, `POST /notifications/:id/open`. CLI `reset-link --workspace <id> --email <e>` prints `<KOINOS_PUBLIC_URL>/reset#<token>` (1 h) once.

Spend (S4a): `/gateway/v1/chat/completions` reserves against `spend_day` and the run budget before the provider and settles after (`KOINOS_WORKSPACE_DAILY_CEILING_USD`, `KOINOS_GLOBAL_DAILY_CEILING_USD`, `KOINOS_RUN_BUDGET_USD`, `KOINOS_KILL_SWITCH`). Boot releases the current day's reservations. CLI `spend set --scope <global|ws:<id>> --usd <n>` sets today's ceiling.
Routes of S6a: `artifacts.ts` (`/rooms/:id/artifacts`, `/artifacts/*`) and `actions.ts` (`/actions/*`: get, approve, cancel; confirm arrives with S6b).

Decisions and holds (S9a): `routes/decisions.ts` (`GET /rooms/:id/decisions`, `POST /rooms/:id/decisions`, `GET /decisions/:id`, `POST /decision-revisions/:id/approve|reject|withdraw`) and `routes/holds.ts` (`POST /actions/:id/holds`, `POST /holds/:id/mark-ready|backup-clear|override-stale`). All are role-gated: no `controlGeneration`, no real principal needed.

## Demo mode (S13a)

`KOINOS_DEMO_MODE_ALLOWED=true` enables `GET /demo/personas`, `POST /demo/act-as` and `POST /demo/faults`; with it off, or with `workspace.demo_mode` false, they answer 404. Auth step 3 re-checks the persona on every request: a cookie session takes it from `auth_session.acting_principal_id` (the `X-Koinos-Act-As` header is ignored there; a failed re-check answers 404, resets the session to the real person and writes `demo.persona_reset`); a FIT request names it in `X-Koinos-Act-As`. `Actor.realPrincipalId` stays the signed-in person. `main.ts` passes one `FaultStore` to both the Jira connector and the routes. An `onSend` hook settles a dropped reply whose action left `dispatching` first (`settleLateFaults`), so `action.fault_injected` is always written. A deactivated persona in a cookie session is the same 404 + reset, not 401 (`resolveSession` checks only the signed-in person).

### Demo setup (S13b)

`POST /demo/setup` (reachable before demo mode; 404 for env off, a non-admin or a persona; 422 without a live installation; under FIT the viewer's token must read the issue) calls `setupDemo` from `@koinos/core`. The CLI `koinos seed-demo --workspace <id> --issue <KEY> --admin-email <e>` (`pnpm seed:demo`) calls the same function as that admin; the env var must be `true` and the address an active non-simulated admin, else it exits non-zero with nothing written.
Releases (S10a): `routes/publications.ts` (`GET|POST /rooms/:id/publications`, `POST /publications/:id/release|reject|withdraw`; the list returns `{ items }`) and `routes/clearance.ts` (`POST /holds/:id/grant-clearance`). Role-gated: no `controlGeneration`.

Personal access tokens (S11a): `routes/tokens.ts` (`GET|POST /tokens`, `DELETE /tokens/:id`, auth `either`; a persona is `forbidden`). `POST /mcp` dispatches on the bearer: `kr_` run token or `kp_` PAT; a PAT never authenticates a browser or Forge route.

Agents (S15): `routes/agents.ts` (`GET /agent-templates`, `GET /agents/:id`, `GET|POST /rooms/:id/agents`, `POST /houses/:id/agents`, `PUT /agents/:id/rooms`, `PATCH /agents/:id`, `POST /agents/:id/retire`). `selectableRoutes` comes from the `selectable` routes of `models` unless a test passes them.
