# Status

Updated 2026-12-10 by the orchestrator.

## Phase
0 · Workflow setup: done (#1, PR #3).
1 · Build spec (Q-14): approved December 9 with DN-1…DN-18 as recommended (PR #5, issue #2; [build decisions](spec/README.md#build-decisions)).
2 · Walking skeleton S0 (#6): split into S0a–S0d (plan and rulings on #6). S0a merged (PR #10); S0b in review (PR #12); S0d approved, draft until S0c (PR #11); S0c next.
3 · Lanes planned, rulings on each issue: S1 #7 (lane A), S3 #9 (lane B), S2 #8 (lane C). Start when S0 merges.

## Open
- #4 guard-main: honour `cd <path>` for branch lookup (workaround: `git -C <path>`).

## Atlassian (ready December 10)
- `koinos-dev.atlassian.net`: users Asha, Ben, Casey; Jira space "Checkout App", key `CKO`; demo issue `CKO-1` "Guest checkout form" (replaces `CHK-12` in the spec; demo seed and UI copy use `CKO-1`).
- `koinos-test.atlassian.net`: second site for the two-site install test (admin only).
- `forge login` done on the user's machine.

## Needed from the user
- Forge credentials visible to agent processes: `forge whoami` from the orchestrator's PowerShell still reports "Not logged in" (the CLI falls back to its file credential store). Set `FORGE_EMAIL` and `FORGE_API_TOKEN` as user environment variables and restart Claude Code. Needed before S3a's live check.
- Forge app registered (`forge register` or developer console); app ID in `.env` as `FORGE_APP_ID`. Before S3a's live check.
- Named Cloudflare tunnel `koinos-dev`: `dev.<domain>` → `http://localhost:3000`; tell the orchestrator the hostname. Before S3a's live check.
- Optional: a second Atlassian account and a CKO issue it cannot see (live "no Jira permission" check, S3c).
- Review of AGENTS.md (orchestrator draft).
- The VM and domain by December 15.
- SubQ unlimited key ends about December 16; judging needs a funded key or OpenRouter. Snap 1.2 was shut down December 7; judgments use `subq-snap-1.3` by configuration (D20, #7 ruling 15).

## Dates
Internal target December 21; cutoff December 22, 2026, noon Pacific. Feature freeze December 17 (11-slices).
