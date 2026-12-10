# 12 · Operations

One Linux VM we operate, Docker Compose, a domain and TLS (Hosting, V1-51). The user deploys; agents never deploy and never hold VM, Forge or provider credentials. Names of services, networks and variables follow [02](02-stack.md).

## 1. Compose (`ops/compose.yaml`)

```yaml
name: koinos
x-logging: &logging { driver: json-file, options: { max-size: 10m, max-file: "5" } }
services:
  caddy:
    image: caddy:2-alpine@sha256:<digest>   # pinned by digest in the file
    ports: ["80:80", "443:443"]
    environment: { KOINOS_DOMAIN: "${KOINOS_DOMAIN:?}" }
    volumes: [./Caddyfile:/etc/caddy/Caddyfile:ro, caddy_data:/data, caddy_config:/config]
    networks: [edge]
    depends_on: { web: { condition: service_healthy } }
    restart: unless-stopped
    logging: *logging
  web:
    build: { context: .., dockerfile: ops/web.Dockerfile }
    env_file: ./env/web.env
    networks: [edge, internal]       # no published port; Caddy reaches web:3000
    depends_on: { postgres: { condition: service_healthy } }
    healthcheck: { test: ["CMD", "node", "dist/healthcheck.js", "/readyz"], interval: 15s, timeout: 5s, retries: 4, start_period: 30s }
    restart: unless-stopped
    logging: *logging
  worker:
    build: { context: .., dockerfile: ops/worker.Dockerfile }   # includes OpenCode 2.0.23, sha256-checked at build
    env_file: ./env/worker.env
    networks: [internal]             # INV-27: no other network
    tmpfs: ["/var/lib/koinos/runs:size=2g"]                     # disposable OpenCode data directories
    cap_drop: [ALL]                  # supervisor runs as root only to spawn each OpenCode run as uid 20000+slot (08 §3)
    cap_add: [SETUID, SETGID, KILL, CHOWN, DAC_OVERRIDE, FOWNER]
    security_opt: ["no-new-privileges:true"]
    depends_on: { web: { condition: service_healthy }, postgres: { condition: service_healthy } }
    healthcheck: { test: ["CMD", "node", "dist/healthcheck.js", "--heartbeat", "/tmp/koinos-worker.hb", "60"], interval: 20s, timeout: 5s, retries: 3 }
    restart: unless-stopped
    logging: *logging
  postgres:
    image: postgres:18-alpine@sha256:<digest>   # pinned by digest
    env_file: ./env/postgres.env
    volumes: [pg_data:/var/lib/postgresql]                      # PostgreSQL 18 image keeps PGDATA under this path
    networks: [internal]             # never published
    healthcheck: { test: ["CMD-SHELL", "pg_isready -U postgres -d $${POSTGRES_DB}"], interval: 10s, timeout: 5s, retries: 6 }
    restart: unless-stopped
    logging: *logging
networks:
  edge: {}
  internal: { internal: true }       # Docker creates no gateway: containers on it alone have no default route
volumes: { pg_data: {}, caddy_data: {}, caddy_config: {} }
```

- Edge modes (one documented setting, not a code fork). **Tunnel mode** (the production default for `koinos.xznon.online`): add `ops/compose.tunnel.yaml`, which replaces `caddy.ports` with `127.0.0.1:3000:80` and mounts `ops/Caddyfile.tunnel` (plain HTTP on `:80`, `auto_https off`, `trusted_proxies static private_ranges`, the same `/gateway/*` 404 and `reverse_proxy`); a `cloudflared` named tunnel on the host forwards the public host to `127.0.0.1:3000`, Cloudflare terminates TLS and no inbound port is open (needs Docker Compose 2.24 or later for `!override`). **TLS mode**: `ops/compose.yaml` alone, Caddy on public 80/443 with its own certificates. Set `KOINOS_TRUST_PROXY_HOPS` to `1` (TLS mode) or `2` (tunnel mode).
- `ops/Caddyfile` (TLS mode): one site block `{$KOINOS_DOMAIN}` with matcher `@gw path /gateway/*`, `respond @gw 404` and `reverse_proxy web:3000`. `/gateway` is reachable only from the internal network (worker → `http://web:3000`); `/api/v1`, `/mcp`, `/forge/*` and the SPA are public.
- Health: `web` `GET /healthz` (process up, no I/O) and `GET /readyz` (database `SELECT 1` and applied migration count equals the count bundled in the image). The worker writes `/tmp/koinos-worker.hb` on every loop iteration (≤ 5 s); `node dist/healthcheck.js --heartbeat <path> <maxAgeSeconds>` exits 0 when the file was modified within that age, else 1 (a missing file counts as stale).
- Egress lock check (`pnpm smoke:egress` → `docker compose -f ops/compose.yaml run --rm --no-deps worker node dist/smoke-egress.js`): exits 0 only if `fetch('https://example.com')` and `fetch('http://1.1.1.1')` fail within 5 s (an HTTP status of any kind fails the check), `fetch(KOINOS_INTERNAL_URL + '/healthz')` returns 200, a probe spawned as slot uid 20001 gets `EACCES` on `/proc/1/environ` and the supervisor's `/proc/<pid>/environ` and sees exactly the allowlisted environment keys (INV-27), and `opencode --version` is 2.0.23. Then `web` must reach `https://example.com`. `pnpm smoke:egress` uses `ops/compose.yaml` alone (the deploy gate); `-- --local` adds `ops/compose.local.yaml` for the local stack. `pnpm smoke:egress -- --turn` (implies `--local`) additionally runs one scripted OpenCode turn through the gateway and the bridge (G7 re-run); it creates a workspace, so it runs only against the local overlays (`ops/compose.local.yaml`, `ops/compose.fake-provider.yaml`), never on the VM. Both run on every deploy before the new `worker` starts (§9, INV-27).

## 2. Environment

Files `ops/env/web.env`, `ops/env/worker.env`, `ops/env/postgres.env` and `ops/.env` (compose interpolation) exist only on the VM, mode `600`, owned by the deploy user, and are git-ignored. The repository commits `*.env.example` with every name, a placeholder and a comment. `web` refuses to start if a required variable is missing or malformed (zod at boot); it never logs values.

| Variable | Service | Req. | Secret | Default / note |
| --- | --- | --- | --- | --- |
| `DATABASE_URL` | web, worker | yes | yes | `postgres://postgres:<pw>@postgres:5432/koinos` |
| `KOINOS_PUBLIC_URL` | web | yes | no | `https://<domain>`; also the Forge remote base URL |
| `KOINOS_COOKIE_SECURE` | web | no | no | `true`; `false` only in `pnpm dev` |
| `KOINOS_MODELS_CONFIG` | web, worker | no | no | `/app/config/models.yaml` |
| `SUBQ_API_KEY`, `OPENROUTER_API_KEY` | web | one per route in use | yes | Boot fails if a route in use (`turns.default`, agent `model_route`s, System One primaries such as `judgments.default`) has a provider without a key |
| `SUBQ_BASE_URL`, `OPENROUTER_BASE_URL` | web | no | no | `https://api.subq.ai/v1`, `https://openrouter.ai/api/v1` |
| `KOINOS_FAKE_PROVIDER_URL`, `KOINOS_FAKE_PROVIDER_KEY`, `KOINOS_FAKE_PROVIDER2_URL`, `KOINOS_FAKE_PROVIDER2_KEY` | web | tests and local acceptance only | keys: yes | Used by `config/models.fake.yaml`; the second provider is the System One fallback |
| `KOINOS_WORKSPACE_DAILY_CEILING_USD` | web | no | no | `5` |
| `KOINOS_GLOBAL_DAILY_CEILING_USD` | web | no | no | `25` |
| `KOINOS_RUN_BUDGET_USD` | web, worker | no | no | `0.50` |
| `KOINOS_TRUST_PROXY_HOPS` | web | no | no | `0`; proxies in front of `web` whose `X-Forwarded-For` entries are trusted for per-IP rate limits: `1` in Caddy TLS mode, `2` in tunnel mode. Entries a client writes beyond the trusted hops never change the key |
| `KOINOS_KILL_SWITCH` | web | no | no | `false`; `true` refuses every model call with reason "model access off" |
| `FORGE_APP_ID` | web | for Forge | no | `ari:cloud:ecosystem::app/<uuid>`; unset → `/forge/*` and FIT auth return 404 |
| `FORGE_JWKS_URL` | web | no | no | `https://forge.cdn.prod.atlassian-dev.net/.well-known/jwks.json` |
| `KOINOS_DEMO_MODE_ALLOWED` | web | no | no | `false`; `true` only on the judging deployment (§7) |
| `KOINOS_SERVICE_TOKEN` | web, worker | yes | yes | 32 random bytes, base64url; same value in both |
| `KOINOS_INTERNAL_URL` | worker | no | no | `http://web:3000` |
| `OPENCODE_BIN` | worker | no | no | `/usr/local/bin/opencode` |
| `KOINOS_RUN_WALL_CLOCK_SECONDS` | worker | no | no | `600` |
| `KOINOS_WORKER_CONCURRENCY` | worker | no | no | `4` |
| `LOG_LEVEL` | web, worker | no | no | `info` |
| `POSTGRES_PASSWORD` | postgres | yes | yes | ≥ 24 random characters |
| `POSTGRES_DB` | postgres | no | no | `koinos` |
| `KOINOS_DOMAIN` | caddy (`ops/.env`) | yes | no | Bare host name for TLS (compose needs a value in tunnel mode too; Caddy ignores it there) |
| `KOINOS_BACKUP_DIR` | host (`ops/.env`) | no | no | `/var/backups/koinos` |
| `KOINOS_BACKUP_REMOTE` | host (`ops/.env`) | no | no | An `rclone` destination for the Sunday copy. Unset: `ops/backup.sh` warns and keeps the local dumps only |

Secrets: generate with `openssl rand -base64 32`; never committed, pasted into chat, issues or logs; rotate `KOINOS_SERVICE_TOKEN` and provider keys by editing the env files and `docker compose up -d web worker`. Forge credentials stay in the user's `forge login` keychain.

## 3. Migrations

Forward-only in production: `docker compose -f ops/compose.yaml run --rm web koinos migrate` applies pending `node-pg-migrate` files under a PostgreSQL advisory lock and prints the applied list. Migrations shipped after the first public deploy are additive (expand, then contract in a later release) so the previous image keeps working on the new schema. `/readyz` fails while the schema is behind the image, so a forgotten migrate shows as unhealthy.

## 4. Operator CLI (`koinos`, in the `web` image)

Run as `docker compose -f ops/compose.yaml exec web koinos <command>`. Links and tokens are printed once to the terminal and never logged.

| Command | Does |
| --- | --- |
| `migrate` | §3 |
| `create-workspace --name <n>` | Standalone workspace (DN-2); prints its ID |
| `invite-admin --workspace <id> --email <e>` | Admin member invitation link (7 days) |
| `reset-link --workspace <id> --email <e>` | Password reset link (1 h) |
| `seed-demo --workspace <id> --issue <KEY> --admin-email <e>` | Same as Admin → demo setup ([10 §7](10-ui.md)); requires `KOINOS_DEMO_MODE_ALLOWED=true`, an empty workspace and an `--admin-email` that is an active, non-simulated admin of it (no inferred caller; format-only issue check). Prints the House ID and the admin it seeded as; a re-run exits non-zero |
| `workspaces` | ID, origin, demo flag, installation, site, created, revoked |
| `ops status` | Per scope: today's spend / ceiling; oldest `queued` job age per lane; `dead` jobs; failed runs 24 h; actions in `unknown` |
| `spend set --scope <global\|ws:<id>> --usd <n>` | Updates today's `spend_day.ceiling_microusd` (cannot go below reserved + spent); later days use the env value |
| `ops jobs [--retry <id>]` | List dead jobs (ID, kind, lane); with `--retry`, requeue one dead job (handlers are idempotent, INV-24) |
| `restore-fixup` | §5 |
| `workspace purge --workspace <id> --confirm <name>` | Deletes a workspace whose installation was revoked ≥ 30 days ago |

## 5. Backup and restore

- Daily 03:15 UTC host cron runs `ops/backup.sh`: `docker compose exec -T postgres pg_dump -U postgres -Fc koinos > /var/backups/koinos/koinos-<UTC date>.dump`, verifies with `pg_restore --list`, keeps 14 dailies, and copies Sunday's dump off the VM with `rclone copy` to `KOINOS_BACKUP_REMOTE` (unset: a warning, exit 0, local dumps kept; the user chooses the destination). `ops/backup.sh` also runs before every deploy. Weekly provider VM snapshot.
- Restore: `docker compose stop caddy web worker`; `docker compose exec -T postgres pg_restore -U postgres --clean --if-exists -d koinos < <dump>`; `docker compose run --rm web koinos migrate`; `docker compose run --rm web koinos restore-fixup`; `docker compose up -d`.
- `restore-fixup` (one transaction per row, events and notifications as usual): every action in `dispatching` → `unknown` with a P0 to its publisher (the send may have happened after the dump, D19); every run in `starting`, `running` or `paused_provider` (the states that hold a token and a process; `queued` runs have neither and are left) → `failed(worker_restart)` with its token revoked; every `claimed` job → `queued`. The action's outcome reuses `timeout` with the detail "Restored from a backup; the send may have happened after it". Nothing is resent automatically; the publisher is offered a retry (D19). Running it twice changes nothing.
- Rehearse a restore into a scratch VM or local compose before submission and once during judging.

## 6. Logs and monitoring

- `web` and `worker` log pino JSON to stdout; Docker keeps 5 × 10 MB per service. Read with `docker compose logs --since 1h web`.
- Request line fields: `reqId`, method, route pattern (never the raw URL), status, ms, `workspace_id`, `principal_id`. Run and job lines: IDs, kind, state, duration, cost. pino `redact` removes `authorization`, `cookie`, `x-forge-oauth-user`, `x-forge-oauth-system`, `x-koinos-csrf` headers. Request and response bodies, message and artifact text, prompts, model output and OpenCode stdout are never logged (V1-53); the supervisor logs only OpenCode exit code and byte counts.
- Monitoring: Admin → ops ([10](10-ui.md)) per workspace, `koinos ops status` globally, and an external uptime check on `https://<domain>/healthz` every 5 min that emails the user.

## 7. Installation flags

- `KOINOS_DEMO_MODE_ALLOWED=true` only on the judging deployment. `workspace.demo_mode` is set only by demo setup (UI or `seed-demo`), never by a migration or env. Turning the env off and restarting `web` hides all demo UI and makes persona actions 404 (INV-29); personas remain as labelled history.

## 8. Local development

As [02 §Local development](02-stack.md#local-development), with one change: Forge does not substitute variables in `remotes.baseUrl`, so the URL is rendered into the manifest. Use a named Cloudflare tunnel with a stable host (`cloudflared tunnel run koinos-dev`, host `dev.<domain>`) so the base URL does not change; each change of remote URL is a major Forge version needing re-consent. Then `KOINOS_PUBLIC_URL=https://dev.<domain> pnpm forge:manifest && forge deploy -e development && forge install -e development --product jira --site <dev site>` (later deploys: `forge install --upgrade` only when scopes or remotes change). `forge tunnel` is not used: the UI resource and remote are both served as in production.

## 9. Deploy (the user runs it)

1. `main` is green in CI; tag `vX.Y.Z` and push the tag.
2. On the VM in `/opt/koinos`: `git fetch --tags && git checkout vX.Y.Z`.
3. `ops/backup.sh`.
4. `docker compose -f ops/compose.yaml build` (in tunnel mode add `-f ops/compose.tunnel.yaml` here and to every `docker compose` command below).
5. `docker compose -f ops/compose.yaml run --rm web koinos migrate`.
6. `docker compose -f ops/compose.yaml up -d postgres web`, then the egress check of §1 with the new `worker` image; on failure stop here (the old worker keeps running).
7. `docker compose -f ops/compose.yaml up -d`. A confirm cut off by the `web` restart is moved to `unknown` with a P0 by the boot sweep ([08](08-runtime.md) §8); check the inbox for P0s after a deploy.
8. Tunnel mode: the `cloudflared` service on the host must be running. Check `https://<domain>/readyz`, sign in standalone, open the Jira global page.
9. The Forge Custom UI is hosted by Atlassian: if `apps/ui` or `apps/forge` changed, `KOINOS_PUBLIC_URL=https://<domain> pnpm forge:manifest && forge deploy -e production`.
10. Rollback: check out the previous tag, steps 4 and 7 (schema is additive, §3). Restore a dump only for data loss.

## 10. Through judging (January–February 2027)

- [ ] VM ≥ 4 vCPU, 8 GB RAM, 60 GB disk; Docker starts at boot; unattended security updates, reboot window announced in the submission notes.
- [ ] Domain paid through at least 2027-04-30; Caddy TLS renews automatically (check once a month).
- [ ] Funded provider key in place before December 16, 2026 (the unlimited SubQ window ends); ceilings §2 set; `ops status` spend checked daily.
- [ ] Change freeze from submission until judging ends: fixes only, each with steps 3–8; no Forge scope or remote changes (they force re-consent on every judge installation).
- [ ] `KOINOS_DEMO_MODE_ALLOWED=true`, and a judge's fresh installation completes demo setup on a test site the day after submission.
- [ ] Uptime alert, off-VM backup and restore rehearsal (§5) verified.
