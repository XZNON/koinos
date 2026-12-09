# @koinos/connectors

Implementations of the connector contract (`@koinos/contracts` `connector.ts`, 09 §1). May import only `contracts`; `core` never imports this package, `web` builds the registry.

- `src/jira/http.ts`: `jiraGet`, a GET with timeout and abort. Logs path template, status and latency only (C-5); never throws for provider behaviour (C-1).
- `src/jira/myself.ts`: `fetchMyself`, the display name for a new Forge principal (09 §2.2 step 3).

- `src/jira/read.ts`, `connector.ts`: `issue.get` under the viewer's own Forge user token (GET only, never throws, never stores); `createJiraConnector()` reports `read: ['issue.get']`. `send` and `reconcile` are placeholders (`not_sent connect_failed`, `read_failed unavailable`) until S6, which registers the send paths.
