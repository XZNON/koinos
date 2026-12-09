# Koinos V1 build spec

The normative description of what V1 builds and how it is checked. Implementers read this, not `research/`. Each file is short on purpose: every line is something to build or something a test checks.

## Precedence

1. [research/DECISIONS.md](../../research/DECISIONS.md) (approved decisions) wins over this spec. A conflict between them is a spec bug: report it on the issue tracker and follow DECISIONS.md until it is fixed.
2. This spec wins over everything in `research/`. Research is an archive; a spec line may link one research section for its reasoning, never as a requirement.
3. Inside the spec: [03 invariants](03-invariants.md) > [05 state machines](05-state-machines.md) > [04 data model](04-data-model.md) > the remaining files. A contradiction between spec files is also a bug to report.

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
| `06-http-api.md` | HTTP endpoints under `/api/v1`: auth, request and response schemas, errors, idempotency, polling feed |
| `07-mcp-tools.md` | Koinos MCP tools for internal runs and external agents: inputs, outputs, grants, idempotency keys |
| `08-runtime.md` | Model gateway, OpenCode worker and supervisor, context compiler, judgments, egress lock |
| `09-integrations.md` | Connector contract, Forge entry and FIT, Jira send, reconcile and read |
| `10-ui.md` | Screens, journeys, polling behavior, demo mode presentation |
| `11-slices.md` | Implementation slices with dependencies, starting with the walking skeleton |
| `12-ops.md` | Compose files, environment, deploy, backups, monitoring for the VM |

Files 06–12 are written in a later stage against 00–05 and MUST NOT redefine terms, tables or states defined here.

## Decisions needed

New product decisions this spec had to make. Each states the default the spec currently assumes; approve or change before the slice that depends on it.

| # | Decision | Recommendation = current default | Affects |
| --- | --- | --- | --- |
| DN-1 | Standalone sign-in method | Email + password (argon2id). No email service: invitation and password-reset links are shown once to the admin who creates them, who passes them on. | V1-01, V1-02, `user_account`, `invitation` |
| DN-2 | Who creates workspaces | No open sign-up. The operator CLI creates a standalone workspace and its first admin invitation; each Forge installation creates its own workspace on first use. Binding a Forge installation to an existing standalone workspace is not in V1. | V1-02, V1-03, `workspace.origin` |
| DN-3 | Joining a Forge identity and a standalone account | "Use Koinos outside Jira" in the Forge entry creates a one-time link code; redeeming it in the standalone app (signing in or creating an account) sets `principal.user_account_id` on the Forge principal, so the person reaches the same workspace from both entries. | V1-04 |
| DN-4 | Where a Jira send can be confirmed | `confirm_send` for a Jira action runs only inside a Forge invocation, using the publisher's invocation user token; the standalone app can approve and shows "Confirm in Jira". Reconcile reads run when a Forge invocation provides a token. Alternative: Forge offline user impersonation so the standalone app can confirm, at the cost of extra consent and policy work. | V1-43, V1-44, 09 |
| DN-5 | What an external agent may see and post | Reads as its person (including their Home and private rooms); every write is labelled "<agent> for <person>". Koinos cannot apply I-1 inside a process it does not compile, so the person is accountable for what their agent posts. Alternative: restrict each token to selected rooms. | V1-46, INV-05 |
| DN-6 | Who creates Houses and rooms | Workspace admins create Houses and grant House admin. House admins and full-grant members create rooms and workrooms. Any member creates a private room with people they can see. The room lead assigns room roles. | V1-06, V1-07, V1-08 |
| DN-7 | Default durations | Control lease 30 min (max 4 h); work lease 10 min, renewable; handoff offer 24 h; invitation 7 days; reset link 1 h; account link code 10 min; PAT 30 days; auth session 30 days sliding. | 05, 06, 07 |
| DN-8 | Judgment switches | Judgments run only in rooms with `judgments_enabled` (off by default, on in the demo seed); a conflict warning shows at P(conflicts) ≥ 0.95, the decision chip at P ≥ 0.95. | V1-36, V1-37, 08 |
| DN-9 | Who may act as a persona in demo mode | Workspace admins of a demo workspace only (the judge account is made admin by the demo seed). | V1-49, INV-29 |

## Resolved conflicts between research and decisions

- External and bring-your-own agents are deferred in 07 §8.1 and UC-26; D23 puts them in V1 (V1-46, V1-47).
- The standalone UI is a Seam in 07 §8.1 and invitations are fixture-seeded in UC-03; D22 puts the standalone app with sign-in and invitations in V1.
- 07 §8.2 has cut lines and a Dec 15 condition for Should items; Q-01 removes cut lines.
- 01, 02 and 05 use "session" records (default room session, personal sessions); Q-16 replaces them with places: Homes, rooms and tasks carry control and ownership.
- 02 binds approvals to `session_control_generation` and a payload digest; 07 §3.2 and 05 §4.9 replace that with `(publisher, revision, target, audience)` plus explicit retirement, used here.
- 03 §4 sees no demo requirement for offline user impersonation; D22 makes it a question (DN-4).
