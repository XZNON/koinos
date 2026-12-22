# Koinos runbook

Not normative: [12 Operations](../spec/12-ops.md) is the spec. The user runs everything here; agents never deploy and never hold VM or provider secrets. Commands print no secret; never paste an env value into chat, an issue or a log.

## 1. VM prerequisites

- Linux VM, 4 vCPU, 8 GB RAM, 60 GB disk; Docker Engine with Compose 2.24 or later (the tunnel overlay uses `!override`); Docker starts at boot.
- Node 22 on the host for `scripts/smoke-egress.mjs` and `scripts/probe-systemone.mjs`.
- `rclone` if you want the off-VM backup copy.
- Tunnel mode only: `cloudflared` as a host service with a named tunnel whose ingress forwards the public host name to `http://127.0.0.1:3000`.
- Repository checked out in `/opt/koinos`.

## 2. Edge mode (one setting)

| | Tunnel mode (default for `koinos.xznon.online`) | TLS mode |
| --- | --- | --- |
| Compose files | `-f ops/compose.yaml -f ops/compose.tunnel.yaml` | `-f ops/compose.yaml` |
| Published ports | `127.0.0.1:3000` only | public 80 and 443 |
| TLS | Cloudflare | Caddy, automatic certificates |
| `KOINOS_TRUST_PROXY_HOPS` | `2` | `1` |

Use the same `-f` list in every `docker compose` command below. Dev host: `https://koinos-dev.xznon.online`; production host: `https://koinos.xznon.online`.

## 3. Environment files

```
cp ops/env/web.env.example ops/env/web.env        # also worker.env, postgres.env
cp ops/.env.example ops/.env
chmod 600 ops/env/*.env ops/.env
```

Fill every name marked required. Secrets: `openssl rand -base64 32`. `KOINOS_SERVICE_TOKEN` is the same value in `web.env` and `worker.env`. `SUBQ_API_KEY` (agent turns and primary judgments) and `OPENROUTER_API_KEY` (the selectable `turns.alt`, which boot counts as in use, and `judgments.fallback`) are both required for the shipped `config/models.yaml`. The password inside `DATABASE_URL` is `POSTGRES_PASSWORD`. Rotate by editing the files and `docker compose up -d web worker`.

## 4. Deploy (12 section 9)

1. `main` is green; tag `vX.Y.Z`, push the tag.
2. On the VM: `git fetch --tags && git checkout vX.Y.Z`.
3. `ops/backup.sh` (skip on the very first deploy).
4. `docker compose build`.
5. `docker compose run --rm web koinos migrate`.
6. `docker compose up -d postgres web`, then `node scripts/smoke-egress.mjs`. On failure stop here; the old worker keeps running.
7. `docker compose up -d`. Check the inbox for P0s afterwards (a confirm cut off by the restart becomes `unknown`).
8. Check `https://<domain>/readyz`, sign in, open the Jira global page.
9. If `apps/ui` or `apps/forge` changed: `KOINOS_PUBLIC_URL=https://<domain> pnpm forge:manifest && forge deploy -e production` (the user only).
10. Rollback: check out the previous tag, steps 4 and 7. Restore a dump only for data loss.

## 5. First run

```
docker compose exec web koinos create-workspace --name "<name>"
docker compose exec web koinos invite-admin --workspace <id> --email <e>     # open the link, set a password
docker compose exec web koinos seed-demo --workspace <id> --issue CKO-1 --admin-email <e>   # needs KOINOS_DEMO_MODE_ALLOWED=true
```

A Forge workspace uses Admin, then demo, or links an account first.

## 6. Health

- `https://<domain>/healthz` (process) and `/readyz` (database and migrations).
- `docker compose ps`: caddy, web, worker and postgres show `healthy`. The worker healthcheck is `node dist/healthcheck.js --heartbeat /tmp/koinos-worker.hb 60`.
- `docker compose exec web koinos ops status`; `koinos ops jobs` lists dead jobs, `koinos ops jobs --retry <id>` requeues one.
- An external uptime check on `/healthz` every 5 minutes that emails you.

## 7. Backup and restore

Cron on the host: `15 3 * * * /opt/koinos/ops/backup.sh`. It keeps 14 daily dumps in `KOINOS_BACKUP_DIR` (default `/var/backups/koinos`) and on Sunday copies to `KOINOS_BACKUP_REMOTE` (an `rclone` destination you choose). With the remote unset it warns and keeps the local dumps only.

Restore:

```
docker compose stop caddy web worker
docker compose exec -T postgres pg_restore -U postgres --clean --if-exists -d koinos < /var/backups/koinos/koinos-<date>.dump
docker compose run --rm web koinos migrate
docker compose run --rm web koinos restore-fixup
docker compose up -d
```

`restore-fixup` moves `dispatching` actions to `unknown` (a send may have happened after the dump; nothing is resent, the publisher is offered a retry), fails live runs and requeues claimed jobs. Rehearse locally with `node scripts/restore-rehearsal.mjs` against the local stack.

## 8. Removing a workspace

`koinos workspaces` lists them. `koinos workspace purge --workspace <id> --confirm "<name>"` deletes one whose installation was revoked at least 30 days ago.

## 9. Forge

Forge production deploy and install are done by you only, with your own `forge login`.
