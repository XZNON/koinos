# @koinos/contracts

zod 3 schemas shared by the server, the UI and MCP: state enums, error codes, job and event kinds, and the S0 route DTOs. Depends on nothing internal (02).

- `src/states.ts`: every enum of the 04 CHECK lists and 05 state tables. `states.test.ts` compares each with `packages/db/migrations/0001_schema.sql`, so a migration that changes a CHECK list must change the enum in the same PR.
- `src/errors.ts`: `ErrorCode` (the 20 codes of 06), `ERROR_HTTP_STATUS`, `ErrorEnvelope`.
- `src/jobs.ts`: `JobLane`, `JobKind` and the lane of each kind.
- `src/events.ts`: `SubjectKind`, `EVENT_KINDS` (closed list), `EventDto`.
- `src/common.ts`: `Uuid`, `CommandKey` (uuid v7), `PrincipalRef`, `listOf`.
- `src/auth.ts`, `invitations.ts`, `rooms.ts`, `chat.ts`, `houses.ts`, `principals.ts`, `notifications.ts`, `home.ts`: request and response schemas, named `<Name>Body` and `<Name>Dto` (06). The S2 DTOs are frozen in S2a.

Append-only: `index.ts`, `errors.ts` and `EVENT_KINDS` only grow. A slice adds its own `src/<area>.ts` and one export line (11, shared-file rules).

Pagination numbers (`bigint` columns) are plain JSON numbers in DTOs; the db package converts them at its boundary.

- `src/connector.ts` (09 §1 connector contract) and `src/forge.ts` (`FitClaims`, `FORGE_ROUTES`).

`sends.ts`: artifact, action and approval DTOs and bodies (S6a).
