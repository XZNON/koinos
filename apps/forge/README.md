# @koinos/forge

The Forge app: a Jira global page (Custom UI = the `apps/ui` forge build) and a Forge Remote pointing at `web` (09 §2.1). It holds no code beyond the manifest.

- `manifest.template.yml`: 09 §2.1. Never edit `manifest.yml`; it is generated and git-ignored.
- `scripts/render-manifest.mjs`: `pnpm forge:manifest` fills in `KOINOS_PUBLIC_URL` and `FORGE_APP_ID` (the uuid or its ARI). A variable set in the environment wins over `.env`; a missing one exits non-zero naming it. Values are never printed.
- `test/manifest.test.ts`: scopes, one remote, no `permissions.external`, routes equal `FORGE_ROUTES`.

## Manual steps (PowerShell, from the repo root; agents never run Forge from Git Bash)

1. Register the app once (`forge register` in this directory, or the developer console) and put its ID in `.env` as `FORGE_APP_ID`.
2. Build the Custom UI and render the manifest: `pnpm build`, then `$env:KOINOS_PUBLIC_URL='https://<tunnel host>'; pnpm forge:manifest`.
3. In `apps/forge`: `forge lint`, `forge deploy -e development`, then `forge install -e development --product jira --site <site>.atlassian.net`.
4. With web running and `FORGE_APP_ID` set, the log shows `POST /forge/v1/lifecycle/installed` returning 204, and a `forge` workspace exists per site.

Changing the remote URL or scopes needs a new deploy and `forge install --upgrade` (12 §8, §10).
