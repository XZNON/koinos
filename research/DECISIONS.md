# Decision log

**Approved** records explicit product direction. A **working agreement** is a direction accepted for the next research walkthrough. **Proposed** records a candidate that still needs a product decision or validation.

## Approved product decisions

| ID | Decision |
| --- | --- |
| D01 | Build a unified organizational workspace for people and agents, with project and team collaboration, assignments to individual engineers, and access to the relevant room or conversation as allowed. Keep Codegeist small and make the platform extensible beyond Atlassian. |
| D02 | Support private rooms with one or more other users and selected agents. Support ask-only, direct context access, and both for permissioned agent collaboration. Connected tools should be usable from Koinos. |
| D03 | Support both an authorized temporary take-the-wheel handover and full session transfer to another user who may never have participated. The user accepted the temporary control-lease approach, and asked for personal and room sessions to carry their history and working context. |
| D04 | Give rooms watchers that observe, maintain context, propagate relevant changes in both directions and intervene when work conflicts with established decisions or cross-team dependencies. Support resolution and overrides where policy permits. |
| D05 | Support human-to-team, human-to-person through their agent, and autonomous agent-to-agent delegation. Monitor assignments against team or room responsibility and skills. |
| D06 | Include a simple native task manager as a local source of truth and fallback. Leverage Jira and other connected tools for their work rather than requiring agents to keep task state in memory. |
| D07 | Reuse a single open-source full harness selected for fit and delivery speed. Consider reusing source directly. Keep watchers and other non-interactive system work in a separate lightweight agent class. |
| D08 | Prioritize context fundamentals as core MVP research, including persistence, chunking, visibility, routing, distribution and control. Preserve the broader roadmap and consider Atlassian apps and separate prize opportunities. |
| D09 | Use Markdown first for human- and agent-readable context. Research will determine which records are authoritative in files and which storage, indexing and update mechanisms support them. |
| D10 | Give each participating agent, room lead and delegated worker a durable way to discover the current direction, its responsibilities and relevant changes. The exact file name, scope hierarchy, ownership and refresh mechanism remain research questions. |
| D11 | Keep Koinos multipurpose. A room can support ordinary multiplayer conversation as well as organized work across domains. |
| D12 | A main agent or room agent with delegation authority can spawn subagents. Give each worker the permitted context necessary for its task, and apply the same scope checks to further delegation. |
| D13 | Make the graphical workspace the primary Koinos experience. People can participate in shared rooms, talk to the same agent and complete the Codegeist walkthrough through the UI. |
| D14 | A backup reviewer with permission both to clear an editorial hold and to publish may do both. They record why they cleared the hold, then separately confirm sending. The disclosure owner authorizes release to guests. |
| D15 | After a full session transfer, a current publisher must give fresh approval for each pending send, even when the draft and recipients are identical to those previously approved. |
| D16 | Give each promised result a named owner, who can be a person or an agent. Contributors can own distinct pieces. Within its team responsibilities, an agent can accept routine work, coordinate contributors and sign off when the agreed criteria are met. Route unresolved conflicts to the appropriate reviewer. |
| D17 | Ordinary work can proceed without special permission or a task-by-task approval. Apply existing access automatically when protected resources are involved. Ask for a decision at the specific step that needs new authority or explicit approval. |
| D18 | The master agent in each session or room monitors its tasks and subagents and directs a restart or reassignment when needed. Run one agent at a time on each atomic task. Its replacement receives the relevant working context so it can continue the same task. [Worker recovery](WORKER-RECOVERY.md) |
| D19 | When Koinos cannot tell whether an approved Jira comment was posted, the agent gives notifying the user top priority. Explain what happened, say that sending again may post a duplicate, and offer the publisher the choice to retry. |
| D20 | Koinos is model-agnostic. The product is the harness; models are replaceable providers behind the gateway and the judgment interface, chosen by configuration. No models run locally. (Q-15) |

## Approved architecture decisions · December 9, 2026

The second-pass decisions in [07 §9](architecture/07-REVIEW-ADRS-AND-DECISIONS.md#9-decisions-requiring-your-approval), approved as recommended except where the row says otherwise.

| Q | Approved direction | ADR |
| --- | --- | --- |
| Q-01 | Codegeist plan of 07 §8.2, revised: V1 is a functional product. It ships the whole MVP tier plus the Should items (QA delegation through `delegate`, the ask-only denial through R1, conflict warnings and the decision chip). No cut lines. Dates are re-planned from December 9. | — |
| Q-02 | Recipients of a released decision that is later superseded may see "source updated, re-release pending". The content of the change is not disclosed. | N6 |
| Q-03 | For a worker with no tools or credentials, "abort acknowledged or process exited, plus gateway token revoked" is D18's confirmed stop in the MVP. Full positive stop applies once workers gain side-effecting tools. | A03 |
| Q-04 | Agent turns run on OpenCode, used unmodified as a separate process: a fresh OpenCode session per run, with the Koinos MCP bridge as its only tool source. Structured-output turns are the fallback if gate G7 fails. | N5 |
| Q-05 | Unaddressed messages in shared rooms activate no agent in the MVP. Opt-in agent-forward rooms are the first post-MVP judgment. | N1 |
| Q-06 | Agent-to-agent limits: delegation depth ≤ 2, ≤ 3 asks per task, one open ask per pair; escalate to the accountable owner. | N1 |
| Q-07 | Personal-agent releases: standing grant for the free/busy declassifier only; every other release per answer. | N6 |
| Q-08 | The watcher covers declared and manifest-derived dependencies deterministically and may hold. Semantic conflict warnings go through `JudgmentOp` and are advisory. | N2, N10 |
| Q-10 | Providers by configuration behind the model gateway: SubQ, with Savant 1.4 for agent turns and Snap 1.2 for judgments, and OpenRouter as a second provider for chat and System One models. Spend ceilings per installation per day. Savant tool calls through OpenCode are checked in G7; if they fail, agent turns use an OpenRouter model by configuration. **Changed 2026-12-22 (#135):** turns moved to Savant 1.5 (`subq-savant-1.5`) by configuration; Haiku 5.5 stays as selectable `turns.alt`. Evidence: `/v1/models` lists it; direct probe `tool_calls` 3 of 3; live stack helper requests 10 of 10, ordinary questions 10 of 10 with no task, draft revise 10 of 10, new draft 5 of 5. Only temperature 1 is accepted (dropped); list price used. | N4 |
| Q-11 | `JudgmentOp` seam with two advisory features: conflict warning and the decision chip. | N9, N10 |
| Q-12 | Standing recovery policy: restart once after confirmed stop, then escalate. | — |
| Q-13 | MVP deferrals of opaque cursors, RLS, the generic outbox, policy epochs and bitemporal decisions; all stay architecturally supported. | A02, DC-3, DC-4 |
| Q-14 | Write a short normative build spec before implementation. | — |
| Q-16 | N12, places not sessions: Home, House, Room or workroom, Task. Private rooms are excluded from full House grants; a full grant covers rooms created later; D03 and D18 read as in N12. | N12 |

| Q-09 | Judge demo mode, approved December 9. An install-level flag lets one judge account switch between labelled simulated personas; only the real account writes to Jira. Real multi-user collaboration with separate accounts always works, and demo mode never turns on outside a flagged installation. A three-account video shows the real multiplayer path. | — |

## Further direction · December 9, 2026

| ID | Decision |
| --- | --- |
| D21 | Koinos does not depend on Atlassian. Jira, Confluence and Forge are integrations Koinos works with, never requirements. Koinos runs standalone with its own identity, rooms, native tasks (D06) and artifacts, and connects other providers through the connector contract. For Codegeist, Forge is one entry and identity adapter onto the same core. |
| D22 | V1 ships a standalone Koinos web app with its own sign-in and invitations, next to the Forge entry in Jira. Both call the same core. |
| D23 | V1 lets people bring their own agents (Claude Code, Codex, Cursor or any MCP client). The Koinos MCP bridge is also served over HTTP with a personal token; the person's agent joins as an agent acting for that person, sees only what that person may see (I-1), and uses the same authorized tools. Because Koinos cannot stop an external process, an external agent holds a task under a renewable lease; on expiry its attempt is fenced, late results become evidence, and the task can be reassigned. Pushing tasks to external agents (A2A) stays post-V1. |
| Hosting | One Linux VM we operate, running Docker Compose with `web`, `worker` and `postgres` services, a domain and TLS. During development, run locally with a tunnel. It stays up through judging. |

## Build spec decisions · December 9, 2026

The build spec (Q-14) is approved. Its product decisions DN-1 to DN-18 are approved as recommended in [docs/spec/README.md](../docs/spec/README.md#build-decisions), "for now": revisit after V1 is built. DN-17 (a fresh one-shot OpenCode process per run): "let's see it working how we are, then we can revisit it later if it feels slow after the fact."

## Agent model · December 11, 2026

| ID | Decision |
| --- | --- |
| D24 | Agents work in two tiers, like other harnesses ([research](AGENT-MODEL.md), #84). **Roles:** people create agents from a few base templates (room master, worker, reviewer; the personal agent stays automatic), each with a name, a duty, a tool set within the template's, a model route from an allowlist and the task kinds it accepts. A room lead creates room agents and a House admin adds agents to rooms of the House; every room gets a room master; suitability no longer needs a fixed team. **Helpers:** `delegate` may ask for a task-scoped helper by name and duty; code creates it with grant ⊆ requested ∩ caller's ∩ template's and the caller's route, membership in the task's room only, retired with the task; at most 3 open helpers per task. The model writes only name and duty; code sets kind, tools, route, scope and membership. Agent-created helpers need no approval (they add no authority, D17) and are labelled with their creator. Schedule: roles (S15) before the feature freeze; helpers (S16) before it only if S15 merges by end of December 13, otherwise after Codegeist. Approved by the user, December 11, 2026 (option 1 on #84). |

## Agent-proposed spaces · December 22, 2026

| ID | Decision |
| --- | --- |
| D25 | Agents may propose places (#133). Tool `propose_space` (room masters by run token; external agents by PAT): a new House by name or the proposal room's House, and 1–8 rooms each with name, one-line purpose, people (named as shown in the room, resolved by code to readers of the proposal room), an optional lead among them and optional existing agents; every room still gets its own room master (D24). Workspace setting **Agents can create spaces**, `ask` (default) or `allow`, set by a workspace admin. `ask`: a pending space proposal, shown in the room's `spaces` panel and as a P2 to the person the agent acts for; a person who may create those places by hand (DN-6) and can read the proposal room approves; that person or the acting-for person may decline; places are created with the approver as actor. `allow`: created at once with the acting-for person as actor and owner, falling back to `ask` when that person lacks the authority. A new House gives named people an `explicit` grant. Proposals only from shared rooms and workrooms, so every reader of a created room can read the proposal room (I-1 unchanged). Created places record the proposal. Approved by the user, December 22, 2026 (#133). |

## Working agreements from the walkthroughs

| Topic | Direction to carry forward | Still to settle |
| --- | --- | --- |
| Sharing task responsibility | Use the Checkout-to-QA case to exercise D16–D18 across people and agents. | Which checks are routine for each team, and how quickly the runtime can confirm a stop and restore the latest reliable checkpoint. [Delegated QA](DELEGATED-QA.md) |
| Recovering an atomic task | Working agreement, December 3, 2026. The room master directs recovery. Once the runtime confirms the old worker stopped, its replacement resumes the same task from saved context and evidence. Each attempt has a number so only the current worker can close the task. | Verify stop confirmation, checkpoint restoration and handling of late results in the demo. [Worker recovery](WORKER-RECOVERY.md) |
| Updating shared work | Review the current artifact alongside the change and any replacement draft. Check which details depend on the changed fact. The findings determine whether to edit a line, revise a section or rewrite. | Whether the room agent reviews its own draft, delegates the check, or uses a different method for larger documents. [Room handoffs](ROOM-HANDOFFS.md) |
| Two people addressing the same agent | Use the room-chat walkthrough as the working baseline. Each question keeps its author and visible reply. Start ordinary questions in room arrival order. Let independent work proceed when a request is waiting. Relevant shared context can inform a follow-up, while proposals remain distinguishable from approved facts. | Test ambiguous replies, concurrent updates and waiting time with two accounts. Exact queue and UI behavior remain provisional. [Room chat](ROOM-CHAT.md) |

## Provisional architecture and scope

| ID | Candidate | Decision still needed |
| --- | --- | --- |
| P01 | Shared, scoped, versioned context units plus retained original evidence, an event history and current views. PostgreSQL is an initial candidate, with hybrid retrieval or pgvector if evidence supports it. | Representation, granularity, retention, and physical storage. |
| P02 | Dynamic Context Compiler with pinned constraints, permission-aware retrieval and versioned freshness. Hybrid push of scoped change signals and pull of authorized content. | Context contract, labeling, ranking, cache and revocation behavior. |
| P03 | Event-driven Daemons, model-assisted conflict detection and deterministic policy enforcement. | Category name, event and action gates, exceptions, and override authority. |
| P04 | OpenCode as the leading full harness, with selected source reuse or a limited fork. Pi is the fallback candidate. | Verify source, license notices, modification cost, runtime overhead and speed to integrate. The earlier two-harness idea was superseded by D07. |
| P05 | Preserve a session's identity and authorized work state through transfer at a safe checkpoint. Resolve any non-transferable material explicitly before claiming complete transfer. | Grant rules, artifact and tool-state portability, and how in-flight work is handled. |
| P06 | Assign authority per task field, with Koinos owning native tasks and task execution state and Jira owning Jira issue fields. Keep a reconciled workspace view. | Confirm the precise boundary and fallback behavior during Jira outages or delays. |
| P07 | Forge interface with Forge Remote for isolated execution. Jira and Confluence are the leading integrations. Rovo, Teamwork Graph, MCP and Bitbucket are conditional. | Validate installation, access, current rules and the smallest viable demo. |
| P08 | Record which approved decision revision informed a draft. Use the link to find affected work, then use scoped search for missing evidence. | Compare this with search alone. Measure missed indirect changes, retrieval time and text read before choosing an index or graph store. |
| P09 | Release a private answer to a named audience. An editor can pause a pending send, and a designated publisher confirms the exact draft and recipients. A temporary control lease alone grants no publication rights. | Decide who grants each permission, appoints backup reviewers and handles revoked access. D14 and D15 govern dual-role reviewers and pending sends after full transfer. [Session handoffs](SESSION-HANDOFFS.md) |

[Hackathon Idea Link](https://chatgpt.com/c/6b03dad7-afb4-83ee-ad67-0d9930324742) · [Architecture proposals](ARCHITECTURE-PROPOSALS.md)
