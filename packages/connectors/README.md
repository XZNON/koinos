# @koinos/connectors

Implementations of the connector contract (`@koinos/contracts` `connector.ts`, 09 §1). May import only `contracts`; `core` never imports this package, `web` builds the registry.

- `src/jira/http.ts`: `jiraGet`, a GET with timeout and abort. Logs path template, status and latency only (C-5); never throws for provider behaviour (C-1).
- `src/jira/myself.ts`: `fetchMyself`, the display name for a new Forge principal (09 §2.2 step 3).

- `src/jira/read.ts`: `issue.get` under the viewer's own Forge user token (GET only, never stores).
- `src/jira/adf.ts`: Markdown to ADF in the 09 §3.3 subset, `adfToPlainText`, and the body fingerprint (`sha256` of collapsed text). Hand-written; no Markdown dependency.
- `src/jira/send.ts`: `comment.create`, the 09 §3.2 table. Exactly one POST, never retried (C-2), with the `koinos.action` property (INV-16). `jiraPost` in `http.ts` tells "no byte written" (`connect_failed`) from a timeout or reset (`unknown`).
- `src/jira/reconcile.ts`: 09 §3.4, GET only; keeps only IDs, author, created time and booleans.
- `src/jira/bucket.ts`: 5 requests a second per installation. `Retry-After` is read (max 60 s) but only reads and reconcile jobs act on it, never `send`.
- `createJiraConnector({ log?, replyFilter? })`: `replyFilter` is the DN-15 seam. S13 sets it; `drop` makes the connector answer `unknown('connection_reset')` after the comment exists.
