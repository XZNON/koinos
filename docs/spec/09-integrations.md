# 09 · Integrations

Connectors and the Forge entry. Koinos runs complete without any of this (D21): a standalone workspace has no connector and every capability except V1-03, V1-30, V1-43, V1-44 works. Terms, tables and states are from [01](01-glossary.md), [04](04-data-model.md) and [05](05-state-machines.md). Endpoints are named by method and path under `/api/v1` ([06](06-http-api.md)).

## 1. Connector contract (V1-45)

The types live in `packages/contracts/src/connector.ts` so that `packages/connectors` (which may import only `contracts`) implements them and `core` re-exports `Connector` as its port. `apps/web` builds a `ConnectorRegistry` at boot and passes it to `core`; `core` never imports `packages/connectors`.

```ts
export type ConnectorId = 'jira';
export interface ConnectorCapabilities { send: Array<'comment.create'>; read: Array<'issue.get' | 'comment.list'>; reconcile: boolean }
/** Credential for one call. Never persisted; never passed to the worker lane or to a run. */
export type ConnectorAuth =
  | { kind: 'forge_user'; installationId: string; apiBaseUrl: string; accountId: string; token: string }   // x-forge-oauth-user
  | { kind: 'forge_system'; installationId: string; apiBaseUrl: string; token: string };                   // x-forge-oauth-system
export interface SendRequest {
  actionId: string;                       // marker value; also the idempotency marker (INV-16)
  operation: 'comment.create';
  target: { cloudId: string; issueKey: string };
  audience: { issue: true };              // V1: everyone who can see the issue; restricted visibility is not in V1
  bodyMarkdown: string;                   // exact text of action.artifact_revision_id
  bodyFingerprint: string;                // sha256 hex of normalized plain text (§3.3)
  publisherAccountId: string;             // principal.atlassian_account_id of the claiming publisher
}
export type SendOutcome =
  | { kind: 'confirmed'; receipt: ProviderReceipt }
  | { kind: 'rejected'; reason: 'forbidden' | 'not_found' | 'invalid' | 'too_large'; status: number; detail: string }
  | { kind: 'not_sent'; reason: 'auth_expired' | 'rate_limited' | 'connect_failed'; retryAfterMs?: number }   // definitely no effect
  | { kind: 'unknown'; reason: 'timeout' | 'connection_reset' | 'server_error' | 'receipt_mismatch'; detail: string };
export interface ProviderReceipt { commentId: string; issueKey: string; authorAccountId: string; created: string; markerVerified: boolean; url: string }
export interface ReconcileRequest { actionId: string; target: SendRequest['target']; publisherAccountId: string; bodyFingerprint: string; claimedAt: string }
export type ReconcileOutcome =
  | { kind: 'found'; receipt: ProviderReceipt }                                   // exactly one marker match, author and body match
  | { kind: 'mismatch'; matches: Array<Pick<ProviderReceipt, 'commentId' | 'authorAccountId' | 'created'> & { bodyMatches: boolean }> }
  | { kind: 'not_found'; scannedThrough: string }                                // no marker in comments created ≥ claimedAt − 5 min
  | { kind: 'read_failed'; reason: 'no_credential' | 'auth_expired' | 'rate_limited' | 'forbidden' | 'unavailable'; retryAfterMs?: number };
export type ReadRequest = { op: 'issue.get'; cloudId: string; issueKey: string };
export type ReadResult =
  | { kind: 'ok'; issue: { key: string; summary: string; status: string; statusCategory: 'new' | 'indeterminate' | 'done'; url: string } }
  | { kind: 'not_found' }                                                        // missing or not visible to the credential; indistinguishable
  | { kind: 'failed'; reason: 'auth_expired' | 'rate_limited' | 'unavailable'; retryAfterMs?: number };
export interface Connector {
  readonly id: ConnectorId; readonly contractVersion: 1;
  capabilities(): ConnectorCapabilities;
  fingerprint(markdown: string): string;   // §3.3; core asks the connector so it never builds ADF
  send(req: SendRequest, auth: ConnectorAuth, signal: AbortSignal): Promise<SendOutcome>;
  reconcile(req: ReconcileRequest, auth: ConnectorAuth, signal: AbortSignal): Promise<ReconcileOutcome>;   // read-only, always
  read(req: ReadRequest, auth: ConnectorAuth, signal: AbortSignal): Promise<ReadResult>;
}
```

Rules:
- C-1 A connector method never throws for provider behaviour; it returns an outcome. A thrown error during `send` is mapped by `core/sends` to `unknown('server_error')` unless the connector had not yet opened the request, which it signals by returning `not_sent('connect_failed')`.
- C-2 `send` makes at most one provider write per call and never retries internally (INV-16, INV-17). `reconcile` and `read` make only GET requests.
- C-3 Mapping to [05 Action](05-state-machines.md#action-external-send): `confirmed` → `posted`; `rejected` → `failed`; `not_sent` → back to `proposed`, approval `retired(presend_failure)`; `unknown` → `unknown` with P0 and an `action.reconcile` job. `ReconcileOutcome` → `found`: `posted` and P0 resolved; `mismatch` / `not_found`: stays `unknown`, `discrepancy` = the outcome; `read_failed`: no change, job rescheduled.
- C-4 No registered connector for `action.connector`, or a workspace without a live `forge_installation`: `propose_send` (MCP and `POST /api/v1/artifacts/:id/actions`) and `GET /api/v1/jira/issues/:key` return `422 connector_unavailable`. Nothing else consults the registry. Test `C-4 core works without connectors`: the integration suite runs every non-Jira test with an empty registry.
- C-5 Connectors log provider status, latency and action ID; never bodies, tokens or issue content (V1-53).

## 2. Forge entry (V1-03, V1-04)

### 2.1 Manifest (`apps/forge/manifest.template.yml`)

Rendered to `manifest.yml` by `pnpm forge:manifest` with `KOINOS_PUBLIC_URL` (the remote base URL differs per Forge environment and Forge does not substitute variables in `remotes`).

```yaml
app: { id: ari:cloud:ecosystem::app/<FORGE_APP_ID>, runtime: { name: nodejs22.x } }
modules:
  jira:globalPage:
    - { key: koinos, title: Koinos, resource: ui, resolver: { endpoint: koinos-api } }
  endpoint:
    - key: koinos-api
      remote: koinos-web
      route: { path: / }                       # invokeRemote paths are /api/v1/... unchanged
      auth: { appUserToken: { enabled: true }, appSystemToken: { enabled: true } }
    - { key: koinos-installed, remote: koinos-web, route: { path: /forge/v1/lifecycle/installed }, auth: { appSystemToken: { enabled: true } } }
    - { key: koinos-uninstalled, remote: koinos-web, route: { path: /forge/v1/lifecycle/uninstalled }, auth: { appSystemToken: { enabled: true } } }
    - { key: koinos-tick, remote: koinos-web, route: { path: /forge/v1/tick }, auth: { appSystemToken: { enabled: true } } }
  trigger:
    - { key: installed, endpoint: koinos-installed, events: [avi:forge:installed:app] }
    - { key: uninstalled, endpoint: koinos-uninstalled, events: [avi:forge:uninstalled:app] }
  scheduledTrigger:
    - { key: tick, endpoint: koinos-tick, interval: hour }
resources:
  - { key: ui, path: ../ui/dist-forge }
remotes:
  - { key: koinos-web, baseUrl: "${KOINOS_PUBLIC_URL}", operations: [compute, storage], storage: { inScopeEUD: true } }
permissions:
  scopes: [read:jira-work, write:jira-work, read:jira-user, read:app-user-token, read:app-system-token]
  content: { styles: [unsafe-inline] }        # Tailwind runtime class styles only; no remote scripts
```

No other scopes. Adding a remote or scope later is a major version that needs admin re-consent; the manifest is frozen before judging (12 §10).

### 2.2 Request authentication (`apps/web` auth plugin)

1. Every Forge request carries `Authorization: Bearer <FIT>`. Verify with `jose` (RS256 only) against `FORGE_JWKS_URL` (default `https://forge.cdn.prod.atlassian-dev.net/.well-known/jwks.json`, cached, refetched on unknown `kid`): `iss = forge/invocation-token`, `aud = FORGE_APP_ID` (the bare uuid or its `ari:cloud:ecosystem::app/` form), `exp`/`nbf` with 10 s skew. A `Bearer` token always means FIT: an invalid one is `401` even beside a valid cookie. With `FORGE_APP_ID` unset, Bearer requests and `/forge/*` are `404`. Failure → `401` (Forge reserves 401 for token failure; every other error body is JSON).
2. `app.installationId` → `forge_installation`. Unknown → create, in one transaction, `workspace(origin='forge', name = context.siteUrl host)` and `forge_installation(installation_id, cloud_id = context.cloudId, site_url = context.siteUrl, environment_id = app.environment.id)`; concurrent firsts resolve by the primary key (loser re-reads). `revoked_at` set → `403 installation_revoked`.
3. `principal` (accountId) → `principal(kind='user', atlassian_account_id)` in that workspace; unknown → create with `display_name` from `GET {apiBaseUrl}/rest/api/3/myself` (user token), called before the transaction (INV-23), and a Home (V1-05). With no user token or a failed `/myself`, nothing is created and the request fails `503 connector_unavailable`; a name is never invented. The first user principal of a Forge workspace gets `is_admin = true`. A FIT without `principal` (lifecycle, scheduled) may call only `/forge/*`.
4. `x-forge-oauth-user` and `x-forge-oauth-system` are kept in the request context as `ConnectorAuth` (with `app.apiBaseUrl`) and also cached per §2.4. They are never written to the database, logs, jobs or events.
5. Persona header (demo mode, INV-29): the Forge build sends `X-Koinos-Act-As: <principal id>`; the auth plugin applies the same check as the standalone persona switch on every request and sets `Actor.principalId`, keeping `real_principal_id`. Without both flags and an admin real principal → `404`.

Every `/forge/*` route rejects a FIT that carries `principal` (`401`), so a Jira user cannot invoke a lifecycle route through `invokeRemote`; a FIT that names its module (`app.module.key`, exact claim confirmed in the live check) must name the route's own endpoint or trigger key, else `401`. `POST /forge/v1/lifecycle/installed` → step 2 (idempotent). If the lifecycle FIT lacks `context.cloudId` or `context.siteUrl`, it is a no-op and the first UI FIT creates the installation. On a revoked installation whose `revoked_at` is within 30 days (DN-13), `installed` clears `revoked_at` and restores the same workspace; old sign-in sessions and PATs stay revoked. Beyond 30 days it stays `403 installation_revoked`. `POST /forge/v1/lifecycle/uninstalled` → `revoked_at = now()`, revoke all `auth_session`s and PATs of that workspace's principals, cancel `queued` runs; `unknown` actions keep their reconcile jobs (they fail with `no_credential` and stay visible). Data is retained 30 days, then deleted by `koinos workspace purge` (12 §4).

### 2.3 Account link (DN-3, V1-04)

- Forge: Settings → "Use Koinos outside Jira" → `POST /api/v1/account-links` creates `invitation(kind='account_link', target_principal_id = actor, expires_at = now()+10 min)`; the UI shows the 8-character code (Crockford base32) and the URL `<KOINOS_PUBLIC_URL>/link#<code>` via `router.open`.
- Standalone `/link`: sign in or create an account (email + password), then `POST /api/v1/invitations/accept {token: code}` (kind `account_link`) sets `principal.user_account_id` on the target principal (05 Invitation `accept`). Guard: the target has no `user_account_id`, and the account has no principal in that workspace (`principal_account_uq`) → else `409 already_linked`. Five wrong codes per account per hour → `429`.
- After linking, the workspace appears in the standalone workspace switcher. Jira sends from the standalone app show "Confirm in Jira" (DN-4) linking to `<site_url>/jira/apps/<app uuid>/<forge_installation.environment_id>/actions/<action id>`.

### 2.4 Token availability

`web` keeps an in-memory map (never persisted): user token per `(installation_id, account_id)` and system token per `installation_id`, each with `seen_at`. A user token is used for at most 60 min after `seen_at` (Forge max TTL 4 h), a system token for 90 min (Forge min TTL 2 h); a `401` from Jira evicts it. The hourly `tick` invocation refreshes the system token. A `web` restart empties the map; the next invocation refills it.

## 3. Jira connector (`packages/connectors/jira`)

### 3.1 Reads (V1-30)
- `issue.get`: `GET {apiBaseUrl}/rest/api/3/issue/{key}?fields=summary,status` with the viewer's user token, synchronously inside the viewer's request (`GET /api/v1/jira/issues/:key`). Results are never stored or compiled into a run: each viewer sees the issue only under their own Jira authority. Standalone shows the key and an "Open in Jira" link (`<site_url>/browse/<key>`).
- Creating a task from an issue copies summary into `task.title` and, if the person ticks it, the description (converted to plain text) into `task.brief`. That copy is the person's own disclosure to the room, recorded as their command.
- `comment.list`: only inside `reconcile`.

### 3.2 The one write (V1-43)
Inside `POST /api/v1/actions/:id/confirm`, after the claim transaction commits (INV-13), with the publisher's `forge_user` auth from that same request. A confirm without a usable publisher user token (standalone, or an expired cache) is rejected with `403 forge_invocation_required` before the claim ([06](06-http-api.md)), so `send` is always called with `forge_user` auth:

`POST {apiBaseUrl}/rest/api/3/issue/{issueKey}/comment`, `Content-Type: application/json`, 10 s timeout, body `{ "body": <ADF>, "properties": [{ "key": "koinos.action", "value": { "actionId": "<uuid>", "v": 1 } }] }`.

| Response | Outcome |
| --- | --- |
| `201` with `id`, `author.accountId = publisherAccountId` | then `GET /rest/api/3/comment/{id}/properties/koinos.action` (5 s): value matches → `confirmed(markerVerified=true)`; read fails → `confirmed(markerVerified=false)`; `404` or other actionId → `unknown('receipt_mismatch')` |
| `201` with another author | `unknown('receipt_mismatch')` |
| `400` / `403` / `404` / `413` | `rejected(invalid / forbidden / not_found / too_large)` |
| `401` | `not_sent('auth_expired')` (token rejected before processing) |
| `429` | `not_sent('rate_limited', Retry-After)` |
| `500`, `502`, `503`, `504`, timeout, reset after the request body was written | `unknown(...)` |
| DNS or TCP connect failure before any byte was written | `not_sent('connect_failed')` |

### 3.3 Body and fingerprint
Markdown → ADF in `jira/adf.ts`, deterministic: paragraphs, headings 1–3, bullet and ordered lists, code blocks, inline code, strong, em, links. Anything else becomes plain text. `bodyFingerprint = sha256(collapseWhitespace(adfToPlainText(adf)))`, computed on our ADF at send and on Jira's returned ADF at reconcile. Body > 32 KB → `rejected('too_large')` before any request.

### 3.4 Reconcile (V1-44, D19)
- Read only: `GET {apiBaseUrl}/rest/api/3/issue/{key}/comment?orderBy=-created&expand=properties&maxResults=100&startAt=n`, paging until a comment older than `claimedAt − 5 min` or the end. Match `properties[koinos.action].actionId = actionId`; exactly one match with `author.accountId = publisherAccountId` and equal fingerprint → `found`; any other match set → `mismatch`; none → `not_found`.
- Credential: the publisher's cached user token, else the installation's system token (an app read of comments; the result stores only IDs, author, created time and booleans, never other comments' text).
- Triggers: job `action.reconcile` (lane `web`, `dedupe_key = action.reconcile:<action id>:<n>`) at +30 s, +2 min, +10 min, +30 min, +2 h, then every 6 h while `unknown`; and "Check again" (`POST /api/v1/actions/:id/check-again`) synchronously in the publisher's request. Reconcile never moves an action except `unknown → posted` (INV-17).

### 3.5 Limits and errors
- Per installation, a token bucket of 5 Jira requests/s in `web`; `429` honours `Retry-After` (max 60 s) for reads and jobs only, never for `send` (C-2).
- Jira unavailable: reads return `failed('unavailable')`, the UI shows "Jira unavailable"; room chat, tasks and drafts are unaffected (UC-91).

## 4. Confluence

Not in V1 (00 Not in V1). No scope, connector or UI is built for it.

## 5. Forge rules checklist (verify before the Forge slice merges and again before submission)

- [ ] Koinos uses Forge Remote, so it is not "Runs on Atlassian"; confirm the Codegeist rules accept a Remote app in the chosen track.
- [ ] Only `remotes: koinos-web` is declared; the Custom UI makes no `fetch` (all calls through `invokeRemote`), so no `permissions.external` entries exist.
- [ ] `operations: [compute, storage]`, `inScopeEUD: true` declared; the app listing states data is stored on the Koinos VM.
- [ ] UI invocations finish in < 25 s: `confirm` budget = claim (< 1 s) + Jira POST (10 s) + property read (5 s); lifecycle and tick handlers return within 5 s and enqueue the rest.
- [ ] FIT tests: expired, wrong `aud`, wrong `iss`, unknown `kid` → 401; FIT of an uninstalled installation → 403 `installation_revoked`; two installations on two sites never see each other's data (INV-02).
- [ ] Comment created through the user token shows the publisher as author in Jira; the `koinos.action` property round-trips; a dropped response reconciles to one comment (03 §5 gates).
- [ ] App installs from the distribution link on a fresh site with no manual steps besides consent.
