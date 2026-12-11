# Status

Updated 2026-12-11 by the orchestrator. Coordination state, not a changelog; history is in the issues and PRs.

## Phase

- 0 Workflow setup: done (#1, PR #3).
- 1 Build spec: done (PR #5); DN-1 to DN-18 approved.
- 2 Walking skeleton S0 (#6): done (PRs #10 to #15).
- 3 Slices S1 to S14: all code merged. The CI journey runs demo steps 0 to 14 on every PR. What remains of S14 (#49) is the deploy and the live checklist, both with the user.
- 4 Three-account run and polish: Dec 18 onward.

## Slices done (PRs)

- S0 #10 #12 #14 #11. S1 #18 #22 #32 #29. S2 #17 #20 #27. S3 #16 #19 #21.
- S4 #30 #38 #53. S5 #31 #34 #41. S6 #28 #33 #39. S7 #40 #44 #50 #64.
- S8 #43 #52 #66. S14a #67. S9 #42 #51. S10 #54 #57 #61. S11 #59 #62 #63.
- S12 #55 #60. S13 #56 #58 #65. S14 #67 #68 #71 #78.
- Fixes: #70 test flakes, #73 race harness, #75 run lock order and attempt revoke job, #77 UI request rate, #80 revoked run on an ended attempt.

## Open work

- No code lanes open. Next: support the deploy and live checklist; fix what they find.
- Open issues: #4 guard-main `cd` handling; #9 (S3 live checks); #49 (S14). #35, #36, #46, #47 and #48 are closed: record their live-check results on those issues or their PRs, as the checklist says.

## Needed from the user

- Run the live checklist: [docs/ops/live-checklist.md](ops/live-checklist.md).
- SubQ funding: the unlimited key ends about Dec 16; judgments (`subq-snap-1.3`) then bill. `OPENROUTER_API_KEY` is also required (turns and judgment fallback).
- Off-VM backup destination (`KOINOS_BACKUP_REMOTE`, optional).
- The VM and the deploy, including production `forge deploy`. Agents never deploy.

## Repository

- Public since 2026-12-11 (the user's decision), so GitHub Actions runs without a billing limit.

## Atlassian

- `koinos-dev.atlassian.net` (Asha, Ben, Casey; space CKO; demo issue CKO-1) and `koinos-test.atlassian.net` (second site). The Forge CLI works from PowerShell only.
- Tunnel `koinos-dev`: `https://koinos-dev.xznon.online` to `http://127.0.0.1:3000`. Production host `koinos.xznon.online`.  Production runs through the Cloudflare named tunnel (decided 2026-12-11, #49).

## Dates

Feature freeze Dec 17. Internal target Dec 21. Cutoff Dec 22, 2026, noon Pacific.
