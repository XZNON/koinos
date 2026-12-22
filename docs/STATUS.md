# Status

Updated 2026-12-14 by the orchestrator. Coordination state, not a changelog; history is in the issues and PRs.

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
- UI redesign (#83 note 4): #86 tokens, primitives and shell (#93); #87 chat, Room, Home (#96); #88 Task, Draft, send card, panels (#97); #89 sign-in, Inbox, House, Settings, Admin (#95); #90 Help center, guided tour, welcome card, info tips (#98, #100). Rules for UI work: the "Design system" and "Help" sections of apps/ui/README.md, and the project skills `.claude/skills/better-ui` and `.claude/skills/animate` (committed in #104).
- UI round 2: #105 dark mode, region colours and small screens (#111); #106 Slack-style chat, Enter to send (#110); #107 clearer agents, Members, panels and Help (#109); #113 polish and a scroll-follow race (#114). Not proved: rendering inside Jira, and the new chat with real agent replies.
- Identity and composer: #119 a colour per person, colour and texture per agent (#120), #123 texture fills the whole name label (#124); #121 typing during a send is kept, sends queue in order (#122). Not proved: inside Jira, and a real persona switch with queued messages (browser check used a stand-in).
- D24 agent model (#84, research note PR #85, spec PR #94): S15 agent roles created by people (#91, PR #99); S16 task-scoped helpers through `delegate` (#92, PR #101).
- Chat and context, from live use (#83 notes 1 and 2): #108 answers quote their question, and context splits before and after it (#112); #115 runs see task results, and a draft rule (#116). Model behaviour under both is not proved: live checks R4 to R6.
- Fixes: #70 test flakes, #73 race harness, #75 run lock order and attempt revoke job, #77 UI request rate, #80 revoked run on an ended attempt.

## Open work

- No code lanes open. Next: support the deploy and live checklist; fix what they find.
- Open issues: #4 guard-main `cd` handling; #9 (S3 live checks); #49 (S14). #35, #36, #46, #47 and #48 are closed: record their live-check results on those issues or their PRs, as the checklist says.

## Resume in a new session

Start prompt: "You are the orchestrator for Koinos. Read docs/STATUS.md, AGENTS.md and docs/spec/README.md, then continue from STATUS."

- Live checklist results: the user reports item IDs (F1 to F12, P1 to P9, M1 to M4, D1 to D6, R1 to R6) from [docs/ops/live-checklist.md](ops/live-checklist.md). Record each result on the issue or PR the checklist names. Each failure becomes an issue and a slice lane, as usual.
- Rulings made during the build are issue comments, not entries in DECISIONS.md. The S14 rulings are on #49: the plan, "Orchestrator rulings (S14)", the tunnel edge, the house-scope retry rule in the demo seed, and Casey's transfer back to Asha at step 13.
- The CI `stack` job runs the full journey (steps 0 to 14) on every PR. The real 10-minute lease wait runs on main pushes and `workflow_dispatch`.
- Agent briefs: give each agent a private scratchpad subdirectory and its own compose project name. It runs only scripts it wrote, commits and pushes as it goes (60-turn limit), and stops every process it started. Never stop the shared `koinos-dev-postgres-1`.
- Merge: `gh pr update-branch`, wait for CI on the new head, then `gh pr merge --squash --match-head-commit <sha>`.
- Hook workaround (#4): run git as `git -C <literal path>`; the guard-main hook does not follow `cd`.

## Needed from the user

- Run the live checklist: [docs/ops/live-checklist.md](ops/live-checklist.md).
- SubQ funding: the unlimited key ends about Dec 16; judgments (`subq-snap-1.3`) then bill. `OPENROUTER_API_KEY` is also required (selectable `turns.alt` and judgment fallback).
- Off-VM backup destination (`KOINOS_BACKUP_REMOTE`, optional).
- The VM and the deploy, including production `forge deploy`. Agents never deploy.

## Repository

- Public since 2026-12-11 (the user's decision), so GitHub Actions runs without a billing limit.

## Atlassian

- `koinos-dev.atlassian.net` (Asha, Ben, Casey; space CKO; demo issue CKO-1) and `koinos-test.atlassian.net` (second site). The Forge CLI works from PowerShell only.
- Tunnel `koinos-dev`: `https://koinos-dev.xznon.online` to `http://127.0.0.1:3000`. Production host `koinos.xznon.online`.  Production runs through the Cloudflare named tunnel (decided 2026-12-11, #49).

## Dates

Feature freeze Dec 17. Internal target Dec 21. Cutoff Dec 22, 2026, noon Pacific.
