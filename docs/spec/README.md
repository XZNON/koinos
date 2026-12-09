# Koinos V1 build spec

The normative description of what V1 builds and how it is checked. Implementers read this, not `research/`. Each file is short on purpose: every line is something to build or something a test checks.

## Precedence

1. [research/DECISIONS.md](../../research/DECISIONS.md) (approved decisions) wins over this spec. A conflict between them is a spec bug: report it on the issue tracker and follow DECISIONS.md until it is fixed.
2. This spec wins over everything in `research/`. Research is an archive; a spec line may link one research section for its reasoning, never as a requirement.
3. Inside the spec: [03 invariants](03-invariants.md) > [05 state machines](05-state-machines.md) > [04 data model](04-data-model.md) > the remaining files; 01, 04, 05 and 06 (error codes) own their terms, tables, states and codes, and no other file redefines them. A contradiction between spec files is also a bug to report.

Use the names in [01 glossary](01-glossary.md) verbatim. MUST marks rules whose violation is a defect even if tests pass.

## Reading map

| File | Purpose |
| --- | --- |
| [00-scope.md](00-scope.md) | V1 capabilities `V1-01…` with decision IDs, the Codegeist demo journey, what is not in V1 |
| [01-glossary.md](01-glossary.md) | One-line definitions and code names of every domain term |
| [02-stack.md](02-stack.md) | Libraries, package layout and import rules, root scripts, processes, local dev, env variable names |
| [03-invariants.md](03-invariants.md) | Normative invariants `INV-01…`: rule, enforcing module, required test |
| [04-data-model.md](04-data-model.md) | PostgreSQL DDL for every V1 table, with the constraints and indexes that enforce invariants |
| [05-state-machines.md](05-state-machines.md) | Transition tables for task, attempt, run, hold, approval, action, handoffs, publication, invitation |
| [06-http-api.md](06-http-api.md) | HTTP endpoints under `/api/v1`: auth, request and response schemas, errors, idempotency, polling feed |
| [07-mcp-tools.md](07-mcp-tools.md) | Koinos MCP tools for internal runs and external agents: inputs, outputs, grants, idempotency keys |
| [08-runtime.md](08-runtime.md) | Router, context compiler, OpenCode supervisor, egress lock, model gateway, judgments, watcher, job kinds |
| [09-integrations.md](09-integrations.md) | Connector contract, Forge entry and FIT, account link, Jira send, reconcile and read |
| [10-ui.md](10-ui.md) | Screens, attribution, UI states, polling, standalone vs Forge, demo mode, the journey by screen |
| [11-slices.md](11-slices.md) | Walking skeleton, slices with owners and dependencies, parallel lanes, dated schedule, Phase 4 |
| [12-ops.md](12-ops.md) | Compose, environment, migrations, operator CLI, backup and restore, logs, deploy, judging checklist |

## Decisions needed

New product decisions the spec had to make. Each line is the recommendation, which is also the default the spec currently assumes. Approve or change each before the slice that depends on it ([11](11-slices.md)).

1. **DN-1** Sign-in: email and password; no email service, so invitation and reset links are shown once to the admin who passes them on.
2. **DN-2** Workspaces: no open sign-up; the operator CLI creates standalone workspaces; each Forge installation gets its own workspace and cannot be bound to an existing standalone one in V1.
3. **DN-3** Account link: "Use Koinos outside Jira" in the Forge entry issues a 10-minute code that, redeemed in the standalone app, attaches a standalone account to the same principal.
4. **DN-4** Jira sends are confirmed only inside the Forge entry with the publisher's own user token; the standalone app approves and shows "Confirm in Jira" (alternative: Forge offline impersonation).
5. **DN-5** PAT scope. D23 already decides that a bring-your-own agent sees only what its person may see, posts as "<agent> for <person>" and leaves the person accountable. Open: whether a PAT may be limited to chosen rooms; the spec assumes no (a PAT covers its person's whole access) and leaves room-limited tokens to after V1.
6. **DN-6** Workspace admins create Houses; House admins and full-grant members create rooms and workrooms; any member creates private rooms; the room lead assigns room roles.
7. **DN-7** Durations: control lease 30 min (max 4 h), work lease 10 min renewable, handoff offer 24 h, invitation 7 days, reset link 1 h, link code 10 min, PAT 30 days, sign-in session 30 days sliding.
8. **DN-8** Judgments only in rooms with judgments switched on (off by default, on in the demo seed), threshold P ≥ 0.95, at most 200 per room per day, decision chip only on messages of 20 or more characters.
9. **DN-9** Only workspace admins of a demo workspace may act as personas; the judge's account (an admin) becomes Asha at demo setup.
10. **DN-10** The first person to open a new Forge workspace becomes its admin.
11. **DN-11** Jira issue content is never stored or given to agents; each viewer reads it under their own Jira authority, Jira tokens live only in server memory (after a restart a Forge page must be reopened before confirming), and delivery checks may read comments with the app's own token.
12. **DN-12** Spend ceilings: $5 per workspace per day, $25 across the installation per day, $0.50 per run; a run stopped by a daily ceiling resumes the next UTC day.
13. **DN-13** Data of an uninstalled Forge workspace is kept 30 days, then purged by the operator.
14. **DN-14** Demo setup is irreversible: it turns the workspace into a demo workspace and is offered only in an empty workspace on a demo-enabled installation.
15. **DN-15** Demo mode offers "Drop the next Jira reply" so the unknown-delivery step (D19) can be shown with a real send.
16. **DN-16** Recovery (Q-12): only a failed internal attempt restarts automatically, once; an attempt stopped by a person, or an external agent whose lease expired, waits for a person to restart or reassign.
17. **DN-17** Each agent run starts a fresh one-shot OpenCode process (about 7 s cold per G7) rather than a warm process; revisit if chat latency is judged too slow.
18. **DN-18** The operations view (spend, queues, failures) is visible to workspace admins only.

## Resolved conflicts between research and decisions

- External and bring-your-own agents are deferred in 07 §8.1 and UC-26; D23 puts them in V1 (V1-46, V1-47).
- The standalone UI is a Seam in 07 §8.1 and invitations are fixture-seeded in UC-03; D22 puts the standalone app with sign-in and invitations in V1.
- 07 §8.2 has cut lines and a Dec 15 condition for Should items; Q-01 removes cut lines.
- 01, 02 and 05 use "session" records (default room session, personal sessions); Q-16 replaces them with places: Homes, rooms and tasks carry control and ownership.
- 02 binds approvals to `session_control_generation` and a payload digest; 07 §3.2 and 05 §4.9 replace that with `(publisher, revision, target, audience)` plus explicit retirement, used here.
- 03 §4 sees no demo requirement for offline user impersonation; D22 makes it a question (DN-4).
