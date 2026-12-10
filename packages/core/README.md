# @koinos/core

Domain use cases. Imports only `contracts` and `db` (02). It does not know HTTP, cookies or sessions: callers pass an `Actor` taken from verified identity.

- `src/authz/`: `Actor`; `check(actor, op, resource)` over room, House and workspace resources (INV-02, INV-03); `access.ts` holds the pure rules (`decideRoomAccess`, `decideOp`), `load.ts` the one SQL loader of facts, `readers.ts` `roomAccessOf` and `listRoomReaders` (the audience of INV-05; S1 never computes readers itself). A `full` House grant gives `direct` access to rooms and workrooms, including later ones, and wins over any row; private rooms and Homes need a row, and a Home also needs its owner or the owner's agent; organization membership grants nothing; no access is `not_found`, a missing role `forbidden`. `ops/index.ts` is the append-only registry. `core/{authz,sends,tasks,handoffs}` never import `core/judgments` (INV-11).
- `src/commands/`: `canonical-json.ts` and `receipts.ts`. `runCommand` serializes on `(principal, commandKey)` with an advisory lock, replays a stored `{status, body}` for the same fingerprint, rejects another with `idempotency_mismatch`, and commits the receipt with the effects (INV-24). `stripForReceipt` removes one-time secrets before storing.
- `src/feed/`: `appendEvent(tx, ...)` increments `room.last_seq` and inserts the event in the caller's transaction (INV-23); `readEvents` pages by `after`, `limit`, `kind` and returns `lastSeq` and `hasMore`.
- `src/notifications/write.ts`: subject reference only; a repeated `dedupeKey` is a no-op.
- `src/places/`: standalone workspace plus its `system` principal "Koinos"; Home; link tokens (32 random bytes, only the SHA-256 is stored); member invitations (create, preview, accept; `grantsAdmin` makes the principal an admin; an invitation email must match case-insensitively, else `forbidden`); houses (create, grants, revoke deleting the principal's rows in the House), rooms (create, list, get, update), members (set, remove), `listPrincipals`; append-only registries `invitation-kinds/index.ts` (kind to accept handler) and `access-loss-hooks.ts` (run in the membership or grant transaction).
- `src/chat/messages.ts`: `postMessage` (in a transaction), `postMessageCommand` (idempotent), `listMessages`. `message.seq` equals its event's `seq`. The router and agents come with S1.
- `src/auth/password.ts`: argon2id hash and verify. Sessions are the web app's (S0c).

Errors are `KoinosError` with a 06 error code. Tests: `*.test.ts` unit, `*.int.test.ts` real Postgres through `@koinos/testkit` and `@koinos/db/testing`.

- `src/forge/`: `resolveInstallation`, `installInstallation`, `revokeInstallation` (09 §2.2 steps 2, lifecycle) and `resolveForgePrincipal` (step 3; the provider name lookup is injected and runs before the transaction).
- `src/forge/account-links.ts`, `link-attempts.ts`, `crockford.ts`: `createAccountLink` (FIT person; 8-character Crockford code, hash stored, 10 minutes, receipt without the code) and `acceptAccountLink` (registered as `account_link` in `invitation-kinds`; the code binds only its target principal); five wrong codes per account per hour in memory. `jira-issues.ts`: `readJiraIssue`, one synchronous read under the viewer's credential, touching no row but the installation lookup (DN-11). `src/connectors/registry.ts`: the `Connector` port and `ConnectorRegistry`; core never imports `packages/connectors`.

S2b: `places/invitation-admin.ts` (create, list, revoke; reset-link helper), `invitation-kinds/password-reset.ts` (registered; `account_link` stays S3c), `places/home.ts`, `notifications/read.ts` and `open.ts`, and `authz/ops/notifications.ts` (`notification.open`, append-only `SUBJECT_CHECKS`, deny by default).

## sends (S6a)

`src/sends/`: drafts with guarded revisions, effective sources, actions, approvals bound to revision, target and audience, and the atomic dispatch claim (no connector calls; S6b adds them). Seams: `placeSourceHolds` (S9, S10), `registerDispatchEndHook` (S8), `retireActiveApprovals` (S8, S9).

## tasks (S5a)

`src/tasks/`: `rules.ts` (pure: 05 transition table, D05 `isSuitable`, INV-07 `childDepth` and `childGrant`, effective controller), `commands.ts` (create or delegate with `parentTaskId`, assign, accept, decline, patch, cancel, fail; G routes check the room or task controller and generation), `lifecycle.ts` (status changes with their event, the acceptance check, waiting on a dependency and its wake, R4 activation), `attempt-start.ts` (`startInternalAttempt`, the seam S7 reuses for restart), `attempt-end.ts` (outcome `completed` only: the shared agent report transition; S7 and S8 extend it) with the append-only `attempt-end-hooks.ts`, `escalate.ts` (`escalateLimit`, a P1 in its own transaction deduplicated on the command key; S10 reuses it), `read.ts` (`TaskDto`, board, `myTasks`). `chat/router.ts` has `routeTaskLifecycle` (R4). `runs/create.ts` has `createAttemptRun`; `runs/claim.ts` has the attempt-run branch (attempt current and `starting`, task `active`, else `superseded`) and the compiler loads a task frame. A task's room is its requesting and output room until S10.
