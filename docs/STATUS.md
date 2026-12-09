# Status

Updated 2026-12-10 by the orchestrator.

## Phase
0 · Workflow setup: done (#1, PR #3).
1 · Build spec (Q-14): approved December 9 with DN-1…DN-18 as recommended (PR #5, issue #2; [build decisions](spec/README.md#build-decisions)).
2 · Walking skeleton S0 (#6): done December 10 (PRs #10, #12, #14, #11). Acceptance: two browsers, one admin, Home room, both see messages in server order within 3 s (local Playwright, real Postgres 18); `commandKey` replay returns the same message.
3 · Lanes running (plans and rulings on each issue): lane A S1a (#7), lane B S3a (#9), lane C S2a (#8).

## Open
- #4 guard-main: honour `cd <path>` for branch lookup (workaround: `git -C <path>`).

## Atlassian (ready December 10)
- `koinos-dev.atlassian.net`: users Asha, Ben, Casey; Jira space "Checkout App", key `CKO`; demo issue `CKO-1` "Guest checkout form" (replaces `CHK-12` in the spec; demo seed and UI copy use `CKO-1`).
- `koinos-test.atlassian.net`: second site for the two-site install test (admin only).
- `forge login` done on the user's machine.
- Tunnel `koinos-dev`: `https://koinos-dev.xznon.online` → `http://127.0.0.1:3000`. Production host: `koinos.xznon.online`.

## Needed from the user
- Forge credentials visible to agent processes: `forge whoami` from the orchestrator's PowerShell still reports "Not logged in" (the CLI falls back to its file credential store). Set `FORGE_EMAIL` and `FORGE_API_TOKEN` as user environment variables and restart Claude Code. Needed before S3a's live check.
- Forge app registered (`forge register` or developer console); app ID in `.env` as `FORGE_APP_ID`. Before S3a's live check.
- Optional: a second Atlassian account and a CKO issue it cannot see (live "no Jira permission" check, S3c).
- Review of AGENTS.md (orchestrator draft).
- The VM by December 15 (domain: xznon.online).
- SubQ unlimited key ends about December 16; judging needs a funded key or OpenRouter. Snap 1.2 was shut down December 7; judgments use `subq-snap-1.3` by configuration (D20, #7 ruling 15).

## Dates
Internal target December 21; cutoff December 22, 2026, noon Pacific. Feature freeze December 17 (11-slices).
