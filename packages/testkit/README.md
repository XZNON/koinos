# @koinos/testkit

Fixtures and fakes for tests. Production code must not import it (lint-enforced, 02).

- `src/fixtures/index.ts`: append-only registry of fixtures. `memberWithHome(db, options)` creates a workspace (unless given), an account, a principal, its Home room and the owner's `direct` row by SQL, and returns the IDs and an `actor`.
- `src/clock.ts`: `createFakeClock()` for code that takes a `now()` function.

Database lifecycle lives in `@koinos/db/testing` (`createTestDb()`); fixtures take its `db`.
Fixtures write rows directly, so they do not exercise the use cases they set up for.
