# @koinos/connectors

Implementations of the connector contract (`@koinos/contracts` `connector.ts`, 09 §1). May import only `contracts`; `core` never imports this package, `web` builds the registry.

- `src/jira/http.ts`: `jiraGet`, a GET with timeout and abort. Logs path template, status and latency only (C-5); never throws for provider behaviour (C-1).
- `src/jira/myself.ts`: `fetchMyself`, the display name for a new Forge principal (09 §2.2 step 3).

S3c adds `issue.get`; S6 adds send and reconcile.
