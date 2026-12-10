# 11 · Slices and schedule

How V1 is built: one walking skeleton (Phase 2), then vertical slices on frozen contracts with at most three implementers in parallel (Phase 3), then integration and submission (Phase 4). A slice goes contract → SQL → use case → API/MCP → screen, stays under ~2,500 non-test lines, and writes the tests of its listed invariants **first** (03: test names start with the INV ID). A slice merges only when `format:check`, `lint`, `typecheck`, `test:unit`, `test:integration` and `build` are green and its acceptance checks pass.

## Shared-file rules (apply to every slice)

- **Schema.** S0 applies the whole of [04](04-data-model.md) as `packages/db/migrations/0001_schema.sql`. Later slices do not edit it. A spec change that needs SQL adds one migration per slice, numbered at merge time (`max + 1`, rebase renumbers), additive only, with 04 updated in the same PR.
- **Contracts.** S0 writes every enum of 04/05 (states, roles, kinds), the full `ErrorCode` list of 06 and the event-kind type. Each slice owns `packages/contracts/src/<area>.ts`. `index.ts` and `errors.ts` are append-only.
- **Registries** (append-only lines; on a rebase conflict keep both): `apps/web/src/routes/index.ts`, `apps/ui/src/routes.tsx`, `packages/mcp/src/tools/index.ts`, `core/compiler/sections/index.ts`, `core/authz/ops/index.ts`, `config/agents/*.yaml`, `config/demo/*.yaml`, `packages/testkit/src/fixtures/index.ts`, `core/tasks/attempt-end-hooks.ts`, `core/sends/dispatch-end-hooks.ts`, `core/places/invitation-kinds/index.ts`, `core/places/access-loss-hooks.ts`, `apps/ui/src/room/panels/index.ts`, `apps/ui/src/room/event-renderers/index.ts` (inline event lines by kind; S6c adds the Send lines, S9 and S10 reuse it), `apps/ui/src/chat/message-actions/index.ts` (per-message actions; S9b adds Record decision, S12 reuses it).
- **Owned paths** below are exclusive while a slice is open. Touching another open slice's path needs the orchestrator's go-ahead. Parallel slices never share an owned path.

## Phase 2 · Walking skeleton

**S0 · Skeleton: repository to one polled message.** Capabilities V1-01 (sign-in), V1-02 (admin invitation accept), V1-09 (feed, no presence), V1-51 (dev compose). INV first: INV-01 (cookie), INV-02 (rooms, messages), INV-23, INV-24.
- Owns: everything initially. The repo layout, all root scripts and the ESLint import rules of [02](02-stack.md); `pnpm@10` in `packageManager`; `ops/compose.dev.yaml` (`postgres:18`); `ops/compose.yaml` skeleton (`caddy`, `web`, `worker`, `postgres:18`, networks of 02); CI with a `postgres:18` service; `packages/db` (Kysely, `withTx`, job enqueue/claim, migrate, codegen, test-database template); `0001_schema.sql`; `core/feed`, `core/commands` (receipts), `core/notifications` writer; `core/authz` minimal (workspace scoping, room membership); web auth plugin (cookie, CSRF), `/auth/*`, `/invitations/preview|accept` (kind `member`), `/rooms/:id`, `/rooms/:id/messages`, `/rooms/:id/events`, `/healthz`, `/readyz`; CLI `koinos migrate|create-workspace|invite-admin`; worker loop claiming a `noop` job and writing its heartbeat; UI shell, `/login`, `/invite`, room chat with 2 s polling.
- Frozen by: 02 all; 04 all; 06 §Conventions, §Auth rows used; 05 Invitation.
- Accept: CI green on a clean clone; `docker compose -f ops/compose.dev.yaml up postgres && pnpm db:migrate && pnpm dev`; `koinos create-workspace` + `invite-admin` → accept link → sign in → post in the Home room from two browsers → both see the message within 3 s in server order; replaying a POST with the same `commandKey` returns the same message.

## Phase 3 · Slices

Each block: capabilities · INV first · owns · depends on · frozen by · acceptance.

**S1 · Agent turn end to end (risk: OpenCode, egress).** V1-10, V1-11, V1-13, V1-15, V1-16, V1-17 (sections 1–3, 7), V1-19 (pass-through only), V1-52; router R1 and R2, Home personal agent (V1-05 agent side). INV first: INV-05, INV-06, INV-09, INV-27, INV-28 (no provider names outside the gateway), INV-30.
- Owns: `core/chat` (router, reply requests), `core/compiler`, `core/runs`, `core/tools`, `packages/mcp` (`get`, `reply`, bearer = run token), `packages/gateway` (route resolution, run-token auth, streaming pass-through), `apps/worker` supervisor, `ops/worker.Dockerfile`, `smoke:egress`, `config/models.yaml`, `config/agents/`, provenance endpoint, reply chips and "Why?" in the room UI.
- Depends on S0 only: tests and local runs use the testkit fixture `roomWithMaster` (workspace, House, room, member, room-master agent definition and principal inserted by SQL, owned by S1 in `packages/testkit/src/fixtures/`); S2's routes are not needed.
- Frozen by 07 §Bearers–§`reply`; 08 §1–§4, §5 endpoints; 03 INV-27.
- Accept: in compose, @mention the room master → `Queued` → `Answering…` → answer attached to the question, with fake provider and with SubQ Savant; `pnpm smoke:egress` passes (example.com unreachable from worker, web reachable); the G7 checks re-run against OpenCode 2.0.23 inside the locked container; an unaddressed message activates nobody; "Why?" lists manifest sources.

**S2 · Places and people.** V1-02 (all kinds), V1-05 (Home screen), V1-06, V1-07, V1-08, V1-09 (presence), V1-12, V1-14. INV first: INV-03, INV-02 (all place routes), INV-26.
- Owns: `core/places`, `core/authz` (access matrix; owner from here on), `/houses*`, `/rooms` (create, list, members), `/principals`, `/home`, `/notifications*`, `/invitations*`, `/rooms/:id/presence`, CLI `reset-link`; UI Home, Inbox, House, Room members and audit panels, Admin `people` and `houses` tabs.
- Depends on S0. Frozen by 06 §Places, §Auth; 05 Invitation; 10 §2 rows named.
- Accept: a full-grant member sees a room created later, an explicit member does not, nobody sees a private room without membership; reset link works once; inbox lists P0 first; a member removed from a room gets 404 on the next poll.

**S3 · Forge entry (risk: two-site install).** V1-03, V1-04, V1-30 (issue read), V1-45 (contract types). INV first: INV-01 (FIT), INV-02 (two installations).
- Owns: `apps/forge`, `pnpm forge:manifest`, FIT verification and Forge token cache in the web auth plugin, `/forge/v1/*`, `/account-links`, account-link accept, `/jira/issues/:key`, `packages/contracts/src/connector.ts`, `packages/connectors/jira` (read only in this slice), the Forge build of `apps/ui` (`invokeRemote`, memory router).
- Depends on S0. Frozen by 09 §1, §2, §3.1; 06 §Forge routes.
- Accept: the app installs on two developer sites; each gets its own workspace; a FIT from site A cannot read site B's room (404); the global page shows the Home; a linked account sees the same workspace standalone; issue summary shows for a viewer with access and "Open in Jira" without.

**S4 · Spend, outages and ops view.** V1-19 (ceilings, budgets, pause, kill switch), V1-53. INV first: INV-28 (ceilings), INV-20 (provider pause part).
- Owns: `packages/gateway` (from S1 on: reservation, settle, circuit breaker, pause, `/gateway/v1/systemone`), `/ops/summary`, CLI `ops status|spend set|jobs`, Admin `ops` tab, reply-chip pause states.
- Depends on S1. Frozen by 08 §5; 06 §Operations; 12 §4.
- Accept: a ceiling of $0.01 refuses the next call with no provider request; fake provider 503 → `Agent unavailable, retrying` → recovers; kill switch → "model access off"; ops view shows spend vs ceiling and queue age.

**S5 · Tasks and delegation.** V1-21, V1-22, V1-23, V1-24, V1-27 (dependency), V1-28, V1-30 (task link). INV first: INV-07.
- Owns: `core/tasks` (task rules, `controlGeneration` guard on task G routes), `/rooms/:id/tasks`, `/tasks/*` except stop/restart, `delegate` tool, router R4 (offer, dependency done, revision), QA agent definition (`team: qa`, `accepts: [verify]`; specialist templates match by kind and team), UI board and Task page (without attempts). Per ruling 1 on #24, S5 also owns the attempt-run claim with its task frame, `startInternalAttempt`, MCP `report` for `work`/`verify` (ends the attempt `completed` through `core/tasks/attempt-end.ts` and the empty `attempt-end-hooks.ts`), the person `report` and the reviewer's accept and revision.
- Depends on S1, S2. Frozen by 05 Task; 06 §Tasks; 07 `delegate`.
- Accept: an unsuitable assignment shows "Queued for <lead>"; the room master delegates `verify` to the QA agent and the finding shows in the requesting room; depth 3 → `limit_exceeded` with escalation; a dependency `done` wakes the waiting task; a person assignee accepts, reports over `POST /tasks/:id/report`, and the reviewer's accept makes the task `done`.

**S6 · Drafts and Jira send (risk: comment as the user).** V1-40, V1-42, V1-43, V1-44, V1-45 (send, reconcile). INV first: INV-12, INV-13, INV-16, INV-17.
- Owns: `core/sends` (actions, approvals; holds table writes come in S9), `/rooms/:id/artifacts`, `/artifacts/*`, `/actions/*` (approve, confirm, cancel, check-again, send-again), `save_draft` (including effective sources, its `stale` flag and `FOR SHARE` read, 08 §7; S9 and S10 add hold placement on save) and `propose_send` tools, the `controlGeneration` guard on its G routes, Jira connector send and reconcile, `action.reconcile` and `action.dispatch_timeout` jobs (lane web), the `web` boot sweep, web job loop, P0 bar, Draft screen and Send card (approval rows).
- Depends on S3, S2. Frozen by 05 Approval, Action; 06 §Artifacts; 09 §1, §3.2–§3.5.
- Accept: on a developer site the comment appears with the publisher as author and the `koinos.action` property; 20 concurrent confirms → 1 POST; a fake Jira that drops the reply → `unknown`, P0, reconcile finds the marker → `Posted`; standalone confirm → `forge_invocation_required` before any claim; `web` killed mid-confirm → after restart the action is `unknown` with a P0.

**S7 · Attempts and recovery.** V1-20, V1-27 (input), V1-29. INV first: INV-18, INV-19, INV-20.
- Owns: `core/tasks` recovery and attempt rules, the other attempt outcomes (extending S5's `attempt-end.ts`), `checkpoint`, `request_input`, `direct_task` tools, late results for `report` (S5 owns its `completed` path), router R3, compiler section 4, `/tasks/:id/stop|restart`, `/runs/:id/stop`, `run.watchdog`, late results, Task page attempts panel.
- Depends on S5. Frozen by 05 Attempt, Run; 08 §3 stop path and recovery; 07 attempt tools.
- Accept: killing the OpenCode process → confirmed stop with evidence → one automatic restart from the checkpoint; a second failure escalates; a person's Stop waits for Restart; the room master's `direct_task` restart after escalation starts a new attempt; the old attempt's output appears as "Late result · evidence only"; worker restart leaves no run `running`.

**S8 · Handoffs and control.** V1-18, V1-31, V1-32. INV first: INV-10, INV-15, INV-22.
- Owns: `core/handoffs`, `/handoffs*`, `handoff.expiry` job, read-only run grants, UI control bar, Handoff offer screen, transfer banners. The `controlGeneration` guard of each G route and MCP write is built by the slice that owns that route (S1, S5, S6); S8 adds the cross-lease tests.
- Depends on S5, S6, S7. **Dec 14 overlap with S7:** S7 owns the attempt-end transaction (`core/tasks/attempt-end.ts`) and exposes an append-only `attemptEndHooks` registry; S8 settles `pending_checkpoint` by registering a hook there (and in S6's action-leaves-`dispatching` hook list) and merges after S7, rebasing on it. Frozen by 05 Handoff tables; 06 §Handoffs, §Conventions G; 07 control generation.
- Accept: lease → recipient steers, lease expiry mid-run → the next draft save gets `stale_generation`; a non-controller's mention gets a `Read-only` answer; transfer during a live attempt → `pending_checkpoint` → `accepted` after it ends, approvals retired even with an identical draft.

**S9 · Decisions, watcher and holds.** V1-33, V1-34, V1-35. INV first: INV-14, INV-25.
- Owns: `core/decisions`, `core/watcher`, hold rules in `core/sends/holds`, `propose_decision` tool, `/rooms/:id/decisions`, `/decisions/*`, `/decision-revisions/*`, `/actions/:id/holds`, `/holds/*` (mark-ready, backup-clear, override-stale), "Record decision", decisions panel, hold rows on the Send card, `Stale` badges.
- Depends on S6, S1. Frozen by 05 Hold, Decision revision; 08 §7; 06 §Decisions.
- Accept: approving v2 marks the v1-based draft stale and holds the send, also when the run declared no `based_on` (manifest union); saving a revision on v2 clears it; a backup clear needs a reason and never sends; the next run's manifest cites v2 only.

**S10 · Releases and asks.** V1-25, V1-26, V1-38, V1-39, V1-41. INV first: INV-04, INV-05 (release path), INV-08.
- Owns: `core/releases`, `ask` tool, `report` for `ask` tasks, `/rooms/:id/publications`, `/publications/*`, `/holds/:id/grant-clearance`, clearance holds on `propose_send` and on every draft save (effective cites, 07), compiler section 5, releases panel, release attribution in chat.
- Depends on S7, S9. Frozen by 05 Publication; 07 `ask`, `get`; 06 §Decisions (publications).
- Accept: Frontend agent asks Backend → pending release → disclosure owner releases → answer in Frontend attributed "Released from Backend"; its direct `get` of a Backend message → `not_found`; an answer citing only house-scope decisions still waits as `pending`; before release the Frontend feed and incoming list show nothing of the answer; a draft whose run omitted `cites` still gets the clearance hold; superseding the cited decision shows "Source updated · re-release pending"; a fourth ask escalates.

**S11 · Bring-your-own agents.** V1-46, V1-47. INV first: INV-21, INV-01 (PAT).
- Owns: `/tokens*`, PAT bearer in `packages/mcp`, `claim_task`, `renew_lease`, `release_task`, PAT inputs of existing tools, `attempt.lease_expiry` job, Settings PAT screen with MCP config.
- Depends on S7. Frozen by 07 §Bearers, PAT tools; 05 Attempt external rows.
- Accept: Claude Code with a PAT lists tools, claims a task, renews; without renewal the attempt is fenced at expiry and the task returns to Assign; revoked PAT → 401.

**S12 · Judgments.** V1-36, V1-37, V1-48. INV first: INV-11.
- Owns: `core/judgments`, `judgment.evaluate` job, `/judgments/:id/dismiss`, conflict-warning note and "Record?" chip in the UI.
- Depends on S4, S9. Frozen by 08 §6; 06 judgments row.
- Accept: fixture conflict on a draft shows an `Advisory` warning; a decision-like message shows "Record?"; provider down → no chip, message unaffected; lint rule blocks `judgments` imports from authz, sends, tasks, handoffs.

**S13 · Demo mode.** V1-49, V1-50. INV first: INV-29.
- Owns: `core/demo`, `/demo/*`, `X-Koinos-Act-As` handling, `config/demo/`, CLI `seed-demo`, persona switcher, amber bar, Admin `demo` tab, the drop-next-reply hook in the Jira connector.
- Depends on S2, S3, S6. Frozen by 10 §7; 06 §Demo mode; 03 INV-29.
- Accept: with either flag off every demo route is 404; demo setup seeds the House and is irreversible; acting as Ben, Approve and Confirm are hidden and the API returns 403; "Drop the next Jira reply" produces the D19 flow.

**S14 · Deploy and journey test.** V1-51, V1-52 (on the VM), all journey steps. INV first: INV-27 on the VM.
- Owns: `ops/compose.yaml` final, `ops/Caddyfile`, `ops/backup.sh`, CLI `restore-fixup|workspaces|workspace purge`, `*.env.example`, Playwright journey (`pnpm test:e2e`) of [10 §8](10-ui.md).
- Depends on all other slices (the compose and backup parts may start on Dec 16). Frozen by 12.
- Accept: deploy steps 1–8 of 12 §9 on the VM; `/gateway` returns 404 from outside; restore into a scratch compose and `restore-fixup` turns a `dispatching` action into `unknown`; the Playwright journey passes against the VM.

## Parallel lanes and schedule

At most three slices are open at once, one per lane; their owned paths are disjoint. A slice that misses its end date moves its lane one day; the freeze date does not move and Phase 4 absorbs the slip.

| Date | Lane A | Lane B | Lane C |
| --- | --- | --- | --- |
| Dec 9 (Wed) | Spec stage C | — | — |
| Dec 10–11 AM | **S0** skeleton (one implementer) | — | — |
| Dec 11–12 | **S1** agent turn + egress (risk) | **S3** Forge entry, two sites (risk) | **S2** places and people |
| Dec 13 | **S5** tasks and delegation | **S6** drafts and Jira send (risk) | **S4** spend and ops |
| Dec 14 | **S7** attempts and recovery | **S9** decisions, watcher, holds | **S8** handoffs and control |
| Dec 15 | **S10** releases and asks | **S12** judgments | **S13** demo mode |
| Dec 16 | **S11** bring-your-own agents | **S14** deploy and journey | Fixes from the journey run |
| Dec 17 | Fixes | **S14** | Fixes · **feature freeze 23:59 IST** |

User prerequisites: Atlassian developer sites (two) and `forge login` by Dec 11; VM and domain by Dec 15; OpenRouter key and a funded provider key before Dec 16 (the unlimited SubQ window ends).

## Phase 4 · Integration and submission (Dec 18–22)

| Date | Item | Done when |
| --- | --- | --- |
| Dec 18 | Production deploy (12 §9); production Forge environment; fresh install on a second site | Journey steps 1–14 pass on the VM; a third clean site installs from the distribution link with consent only |
| Dec 18 | Three-account journey | Asha, Ben, Casey in three browsers complete 00's journey; D15, D14 and D19 steps observed |
| Dec 19 | Demo mode rehearsal | A judge-like account on a fresh site: install → demo setup → journey with personas, under 15 minutes, no operator help |
| Dec 19 | Setup docs | README for judges: install link, demo setup, journey script, what is simulated; operator notes from 12 |
| Dec 20 | Video | Three-account recording of the journey, under 5 minutes; persona labels visible where used |
| Dec 20 | Restore rehearsal and backups | 12 §5 rehearsal done; off-VM copy verified |
| Dec 21 | **Internal submission** | Devpost entry complete with video, repo, install link; change freeze starts (12 §10) |
| Dec 22, 12:00 PT | **Codegeist cutoff** (Dec 23, 01:30 IST) | Buffer only: fixes with the full deploy steps, no features |
