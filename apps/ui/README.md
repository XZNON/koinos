# @koinos/ui

React 19 + Vite 6 single page app. The standalone build is `dist/standalone`; the Forge build is `dist-forge`.

Imports `@koinos/contracts` only among workspace packages (02); `@forge/bridge` only in Forge code. Every response is parsed with the contract schema.

## Screens (S0)

`/login`, `/invite#<token>`, `/home` (the Home room chat), `/rooms/:roomId`, and a not-found page. `src/routes.tsx` is an append-only registry.

## Behaviour

- `src/api/client.ts`: one `ApiClient` interface and its `fetch` implementation (cookie credentials, `X-Koinos-Csrf: 1` on mutations, error envelope to a typed `ApiError`).
- `src/lib/poll.ts`: room feed every 2 s visible, 15 s hidden; back off 2, 4, 8, 16, 30 s; "Reconnecting..." after two failures; a 404 stops polling (10 §5).
- `src/lib/merge-feed.ts`: merges by `seq`, ignores redelivery. Messages render in server order.
- `src/lib/command-key.ts`: one uuid v7 `commandKey` per user action, reused when the same click is retried (INV-24). Mutations are not optimistic.

## Forge build (S3b)

`vite build --mode forge` builds `dist-forge` with entry `src/forge/main.tsx`; `scripts/check-forge-dist.mjs` (run by `build`) checks relative assets and no remote script.

- `src/api/forge-client.ts`: the same `ApiClient` over `invokeRemote` (`/api/v1` paths, no CSRF header, no `fetch`); the route table is shared with the fetch client through `createClient` in `client.ts`.
- `src/forge/history.ts`: syncs the memory router with `view.createHistory()` (deep links, no echo loop).
- `src/routes.tsx`: `standaloneOnly` routes (login, invite; later reset and link) are left out of `appRoutes('forge')`.
- `src/lib/open-external.ts`: `<a target=_blank>` standalone, `router.open()` in Forge. The Shell hides sign-out in Forge and never redirects to `/login`.

## Dev

`pnpm dev` serves on `http://localhost:5173` and proxies `/api` to web on `http://localhost:3000`. Set `KOINOS_PUBLIC_URL=http://localhost:5173` so the CSRF `Origin` check passes and invite links point at Vite.

The browser test lives in `/e2e` (`pnpm test:e2e`); see `e2e/skeleton.spec.ts` for its environment.
