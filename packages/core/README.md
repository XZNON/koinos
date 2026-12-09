# @koinos/core

Domain use cases. Imports only `contracts` and `db` (02). It does not know HTTP, cookies or sessions: callers pass an `Actor` taken from verified identity.

- `src/authz/`: `Actor`, and `check(actor, op, resource)` for `room.read` and `room.post`. Another workspace or no `room_member` row is `not_found`; `ask_only` read is `not_found`, post is `forbidden`. `ops/index.ts` is the append-only registry. `core/{authz,sends,tasks,handoffs}` never import `core/judgments` (INV-11).
- `src/commands/`: `canonical-json.ts` and `receipts.ts`. `runCommand` serializes on `(principal, commandKey)` with an advisory lock, replays a stored `{status, body}` for the same fingerprint, rejects another with `idempotency_mismatch`, and commits the receipt with the effects (INV-24). `stripForReceipt` removes one-time secrets before storing.
- `src/feed/`: `appendEvent(tx, ...)` increments `room.last_seq` and inserts the event in the caller's transaction (INV-23); `readEvents` pages by `after`, `limit`, `kind` and returns `lastSeq` and `hasMore`.
- `src/notifications/write.ts`: subject reference only; a repeated `dedupeKey` is a no-op.
- `src/places/`: standalone workspace plus its `system` principal "Koinos"; Home; link tokens (32 random bytes, only the SHA-256 is stored); member invitations (create, preview, accept; `grantsAdmin` makes the principal an admin; an invitation email must match case-insensitively, else `forbidden`); `getRoom`.
- `src/chat/messages.ts`: `postMessage` (in a transaction), `postMessageCommand` (idempotent), `listMessages`. `message.seq` equals its event's `seq`. The router and agents come with S1.
- `src/auth/password.ts`: argon2id hash and verify. Sessions are the web app's (S0c).

Errors are `KoinosError` with a 06 error code. Tests: `*.test.ts` unit, `*.int.test.ts` real Postgres through `@koinos/testkit` and `@koinos/db/testing`.

- `src/forge/`: `resolveInstallation`, `installInstallation`, `revokeInstallation` (09 §2.2 steps 2, lifecycle) and `resolveForgePrincipal` (step 3; the provider name lookup is injected and runs before the transaction).
