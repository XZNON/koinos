# @koinos/web

The web process: the Fastify server (`src/main.ts`, `pnpm dev`) and the operator CLI.

## Operator CLI (`koinos`, 12 §4)

`pnpm --filter @koinos/web koinos <command>` in development (reads `.env`); `koinos <command>` in the `web` image.

| Command                                     | Does                                                                                                                                          |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `migrate`                                   | Applies pending migrations under the advisory lock; prints the applied list                                                                   |
| `create-workspace --name <n>`               | Creates a standalone workspace (DN-2) and its `system` principal "Koinos"; prints the workspace ID                                            |
| `invite-admin --workspace <id> --email <e>` | Prints `<KOINOS_PUBLIC_URL>/invite#<token>`, valid 7 days. The invitation makes its accepter a workspace admin. Only the token hash is stored |

Links and IDs go to stdout only, never to a logger (12 §4). The link is shown once; run the command again for a new one. Exit code is non-zero on any failure. Needs `DATABASE_URL`, and `KOINOS_PUBLIC_URL` for `invite-admin`.

## Server

`pnpm dev` runs the server on `PORT` (3000) with `.env`; the UI dev server proxies `/api` to it, and `KOINOS_PUBLIC_URL` must be the origin the browser uses (`http://localhost:5173` in dev) because the CSRF check compares `Origin` to it. Boot fails naming any missing variable, never its value.

- Routes live in `src/routes/*.ts`, registered in `src/routes/index.ts` (append-only) under `/api/v1`; `/healthz` and `/readyz` sit outside it. Each route declares `config: { auth: 'cookie' | 'fit' | 'either' | 'public' }`.
- `src/plugins/auth.ts` runs the 06 pipeline steps 1 to 4: authenticate (401), CSRF on mutating methods (`X-Koinos-Csrf: 1` and matching `Origin`), actor, rate limit. `cookie` is implemented; the `fit` authenticator slot is filled from S3a.
- Rate limits use `@fastify/rate-limit` (in-memory store) from the auth plugin's `preValidation` hook (after auth and CSRF, before validation): 10 per minute per IP and per email on `/auth/sign-in` and `/invitations/*`, 300 per minute per principal elsewhere.
- Sessions: 32 random bytes, only the SHA-256 stored, 30-day sliding expiry, cookie `koinos_session`.
- The built SPA in `apps/ui/dist/standalone` is served with an `index.html` fallback when it exists.
- Logs carry the route pattern, never the raw URL, and never bodies.
