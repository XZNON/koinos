# Koinos technical architecture for joint review

December 3, 2026 · Architecture candidate

## Executive summary

Koinos is a persistent workspace for people and agents. A room retains its work, decisions and artifacts across model resets and changes of controller. Recommend a modular workspace backend backed by PostgreSQL, with a separately supervised execution runtime, a scoped Context Compiler and connectors that execute consequential actions under the actual human or service identity. For Codegeist, use a Forge project page as the entry point, one restricted OpenCode harness for drafting, and a separately authorized Jira comment as the external action. Approve the logical design jointly after reviewing the risks and feasibility results below. Production scope, provider choice and deployment details require further evidence.

| Reference | Purpose |
| --- | --- |
| [Data, context and authorization](02-DATA-CONTEXT-AND-AUTHORIZATION.md) | Data authority, isolation, retrieval, events, real-time transport and technical alternatives |
| [Runtime and integrations](03-RUNTIME-AND-INTEGRATIONS.md) | Harness source review, isolation, agent execution, Forge/Jira and deployment |
| [Architecture review and validation](04-REVIEW-AND-VALIDATION.md) | Independent challenge, requirement traceability, failure cases and empirical gates |
| [Decision log](../DECISIONS.md) | Approved product decisions, working agreements and existing proposals |

## Discovery and decision authority

The repository contains the original 111-section concept and 20 follow-on Markdown notes on vision, requirements, Codegeist, context, rooms, session control, tasks and recovery. There is no application source or committed history. OpenCode and other upstream implementations supply code evidence for the candidate integrations. Use the decision log for approved direction, the original concept for scope and intent, and the subsequent walkthroughs for examples. The Codegeist sketches vary in breadth. This review treats the three-account, one-real-comment walkthrough as the minimum proposed proof and the project/team-room scenario as wider product coverage. Neither replaces the other. [Original concept](../references/idea_AGENTS%282%29.md) · [Research index](../README.md) · [MVP proposal](../MVP-SCOPE.md) · [Codegeist feasibility](../CODEGEIST-HANDOFF-FEASIBILITY.md)

### Requirements that drive the design

| Requirement group | Architectural consequence | Existing basis |
| --- | --- | --- |
| Multipurpose, graphical and multiplayer | A standalone workspace model with one room experience for conversation and visible work. A host such as Jira supplies an entry point. Software projects and community planning use the same primitives. | D01, D02, D11, D13 |
| Shared state outlives model runs | Store source material, current decisions, visible activity and revisions under stable IDs. A fresh run can assemble context. Markdown remains the human- and agent-readable content format. | D08–D10, original §§2–7, 20–21, 42–51 |
| Private inputs and controlled disclosure | Treat read, ask, publish, control and execution as distinct rights. A private answer acquires a shareable version through a release decision. | D02, D14, D15, original §§15–19 |
| Delegation and recovery | A named person or agent owes the result. A room/session master coordinates, and the runtime enforces one agent per atomic task. Save enough evidence to restart that task. Routine work uses existing authority without prompting. | D04–D07, D12, D16–D18 |
| External actions and human control | Hold, review, control lease, full transfer, connector dispatch and delivery reconciliation each have explicit state. Alert the publisher promptly on unresolved delivery. | D03, D06, D14, D15, D19 |
| Future interoperability | Stable provider and agent contracts can accommodate further connectors, a later agent protocol, more advanced artifacts and stricter organizational policy. | D01, original §§10–11, 54–62, 75–94 |

### Product and scope questions surfaced by discovery

- The concept offers multiple workspaces, houses and private scopes. Adopt a workspace as the first data-isolation boundary, with a separately modeled organization above it for administration. Start with one workspace per installation in Codegeist. Workspace mapping and whether organization admins can access private content require product review. The proposed default gives administration explicit operations and private content its own grants.
- A conversation, Koinos session and harness thread each have different lifetimes. A conversation is what people read together. A session carries ongoing work and control. A harness thread is one runtime’s execution history. Show one default shared session per room initially, with personal sessions in their own visible scope. Additional sessions, joins and forks require clear affordances. Workspace-first home with a prominent personal-agent entry remains a UX hypothesis.
- The original suggests agent forks and independent reviews, while D18 limits execution to one agent per atomic task. Parallel alternatives need distinct deliverables and their own work IDs. A reviewer has a separately assigned review task.
- D17 favors flow without approval prompts for ordinary work. D14 and D15 apply to a specific outbound send. A draft can remain useful and editable while distribution waits. Group approvals in the original vision are a future extension of revision-bound decisions. The Codegeist comment has one publisher.
- The proposed durable room record and user-directed deletion pull in different directions. Model retention by content category and remove content from indexes, snapshots and object storage when policy says so. Keep a minimal audit tombstone where lawful. Retention periods, backups, holds, export and deletion SLAs need product and operational policy.

## System structure

```mermaid
flowchart LR
    User["People"] --> UI["Workspace UI or Forge project page"]
    UI --> Edge["Identity and command adapter"]
    subgraph Core["Workspace backend"]
        Edge --> Commands["Room, session, task and artifact commands"]
        Commands --> Policy["Authorization and action policy"]
        Commands --> Views["Authorized room and inbox views"]
        Commands --> DB[("PostgreSQL state, jobs and event outbox")]
        DB --> Watch["Watchers and dependency routing"]
        Watch --> Commands
        Commands --> Compiler["Context Compiler"]
        Commands --> Gateway["Connector gateway"]
    end
    Compiler --> Supervisor["Execution supervisor"]
    Supervisor --> Workers["Isolated harness workers"]
    Workers -->|"Progress, evidence and proposed commands"| Commands
    Gateway --> Jira["Jira and future providers"]
    Views --> UI
```

| Boundary | Owns | Contract with other parts |
| --- | --- | --- |
| UI and host adapter | Navigation, authenticated entry, input, progress and acknowledgments | Accept host identity evidence server-side. A write response supplies the authoritative revision. Reconnect with a scoped cursor or reload a permitted snapshot. |
| Workspace core | Tenant, membership, conversations, sessions, tasks, grants, published revisions, approvals and delivery intentions | Commands check current state and authority with typed inputs. The domain transaction updates state and records durable work and events together. |
| Coordinator and watchers | Task plans, dependency changes, progress monitoring and notices | The master can propose coordination changes. A worker supervisor and guarded commands enforce transitions. Watchers route authorized event references and use stable dedupe keys and bounded fan-out. |
| Context Compiler | A bounded attempt-specific input assembled from current, permitted records | Returns selected text/references, revision and policy tokens, and provenance. Re-resolve the authoritative inputs after access or dependency changes. |
| Supervisor and harness | Actual process lifecycle, local tool steps and working files | Start idempotently by run ID, report positive termination and persist checkpoints. Send output as data and proposed actions. All connector credentials remain at the gateway. |
| Connector gateway | External HTTP calls, call identity and operation receipts | Validate the exact operation, current actor, target, revision, audience, hold and provider authority. Maintain the distinction between a confirmed receipt, a definite failure and an unknown outcome. |

These modules can use one codebase. Run the worker separately with enforceable process, filesystem, network and resource boundaries. A code interpreter or model-facing file tool is a higher trust boundary than the room API. The initial hosted deployment assumption is one region with backups and supervised workers. A single database unifies consistency-sensitive operations and creates a shared availability dependency. Keep external I/O, context compilation and model execution outside domain transactions. [Shopify’s modular monolith experience](https://shopify.engineering/deconstructing-monolith-designing-software-maximizes-developer-productivity) · [NIST application container security guide](https://csrc.nist.gov/pubs/sp/800/190/final)

## User and application lifecycle

1. **Provision and enter.** Verify the hosted or Forge principal, resolve tenant membership, apply invitation audience and create a default workspace view. Asha opens Checkout and sees recent rooms, personal work and action requests. Invites, seat removal and uninstall change access through explicit lifecycle operations. A revoked user’s next read and subscription refresh deny protected content. Project and room links resolve only inside the authorized workspace.
2. **Converse.** Humans can talk without an agent activation. An explicit agent request stores an attributable message and a reply request. The UI confirms receipt from the database. The default room agent queues requests in arrival order, with a waiting turn yielding to independent useful work. Replies attach to the initiating message. The room can still receive messages while its worker waits. Presence is short-lived and may be stale after reconnect.
3. **Turn a request into work.** “Verify checkout retries on build 42 and draft a note for QA” creates one tracked commitment and a draft deliverable. The master proposes or accepts it within policy. Delegation passes an explicit brief, capabilities, audience and dependencies. A team lead, human or agent, can accept on the team’s behalf within its remit. Parallel checks receive distinct atomic task IDs. A blocker records who owes the next step.
4. **Compile and execute.** Deduplicate the scheduled job and claim the current attempt. Resolve the active decision and artifact revisions, then retrieve permitted history within the token budget. Start a restricted worker with an isolated workspace and a deadline. Persist validated progress, evidence and the attempt’s provenance. The model may propose states and actions. Guarded commands apply them against current versions.
5. **Handle change.** An authorized decision changing build 42 to build 43 invalidates the tested input. Preserve the prior run as historical evidence. The master stops or marks the current test stale before arranging a new run. A Jira assignee change can alter access and routing. Recheck visibility and the relevant inputs, then continue any still-valid test and update who receives the result. A watcher links the alert to the changed dependency and sends a summary to the permitted audience.
6. **Collaborate or hand over.** A temporary lease changes steering until it expires, is returned or is revoked. Full transfer changes session ownership at a saved checkpoint and carries the authorized history, draft, holds and pending work. Re-evaluate context for the recipient. A lease grants no publishing rights, and task and Jira assignments each have their own explicit operation. Full transfer invalidates unconsumed publishing approval under D15. A dispatched operation remains tracked to its actual outcome.
7. **Review, release and deliver.** A routine QA check can close under D17 when its criteria are met. The result can say the bug persists. A publisher approves the exact outbound revision and audience. A backup with both rights can clear a hold with a reason and then separately confirm sending. The connector uses the approved actor’s current authority and writes once per claimed dispatch. A lost reply triggers read-only reconciliation and the D19 priority notification if unresolved.
8. **Recover and return.** A failed worker leaves a task in recovery. After positive stop evidence, the master starts the next numbered attempt using saved evidence. A late arrival from a previous attempt can be inspected without closing the current task. Returning participants see the actual state, revision, evidence, owner and next action. Archive an inactive room, suspend an agent and cancel pending work as separate actions. Deletion and external uninstall revoke access, stop work and trigger cleanup according to policy.

### Cross-room release and external send

```mermaid
sequenceDiagram
    participant U as Checkout participant
    participant K as Workspace backend
    participant Q as QA room and worker
    participant P as Publisher
    participant J as Jira
    U->>K: Request check for build 42
    K->>Q: Deliver scoped brief and evidence access
    Q->>K: Store run and proposed result
    K->>K: Verify evidence and released audience
    K-->>U: Show QA finding and source references
    P->>K: Approve exact comment revision and audience
    K->>K: Claim dispatch with current policy and hold state
    K->>J: Create comment using publisher identity
    alt Receipt available
        J-->>K: Created with comment ID
        K-->>U: Posted with link if visible
    else Reply lost
        K->>J: Read visible comments and look for action marker
        K-->>P: Posted or priority alert with retry choice
    end
```

For an event-planning room, substitute invitation text, private venue evidence, guest release and an outbound delivery adapter. The release record is created by the authority for the private source. It gives the receiving room a versioned answer without disclosing the source. Authoring, revision inspection, temporary control, transfer, holds, and final approval use the same model. Event-planning delivery is a design coverage case, with Jira the candidate connector for the first demo.

## States and system contracts

| Record | Principal states and transitions | Important guards |
| --- | --- | --- |
| Room | active → archived → delete pending → purged | Stop new actions on archive as policy defines. Purge revokes access before cleanup. Preserve authorized export and any applicable legal hold. |
| Agent definition | draft → ready ↔ suspended → retired | Changes create a definition revision. Suspend by disabling new work and requesting active stops. Retirement preserves historical attribution. |
| Session | idle ↔ active ↔ paused → closed | Owner, current controller and transfer are explicit. A lease has grantor, bounds and expiry. A transfer offer applies only when accepted against the expected revision and a safe checkpoint. A session can outlive all runs. |
| Task | offered → accepted → active ↔ waiting/recovering → review → done; cancellation and failure have explicit outcomes | No dependency cycles. One accountable owner. A waiting or recovered task uses the same ID. A failed verification can be complete as work while its finding keeps the underlying issue open. |
| Worker attempt | starting → running → stopping → stopped, or running → exited; unknown remains unresolved | At most one physical execution per atomic task. Retry start by the same run identity. New attempt only after verified termination. A previous attempt cannot update current state. |
| Tool delivery | proposed → ready → dispatching → posted/failed/unknown; unknown → confirmed outcome or explicit new action | Holds and revocations invalidate eligible dispatch before claim. In-flight outcomes remain reconcilable. Retry a definite pre-send failure only under current approval. An unresolved resend needs D19’s explicit publisher choice. |

### Representative interface contracts

The names below are descriptive, versionable interfaces for joint review. A Forge UI bridge may carry these operations in place of literal routes. JSON field types and actor derivation are normative within this candidate. IDs are opaque strings. Versions are integers or opaque tokens defined by the object. An example mutation envelope is:

```json
{
  "commandId": "uuid",
  "expectedVersion": 7,
  "input": { "revisionId": "rev-42", "audienceVersion": "aud-9" }
}
```

| Interface | Request and response | Actor, concurrency and retry |
| --- | --- | --- |
| New REST `POST /v1/rooms/{roomId}/messages` | `{commandId, text, replyTo?: ID, addressedAgent?: ID}` → `{messageId, requestId?: ID}` | Server resolves principal and visible reply target. Replay same command and payload to get original receipt. Reusing its key with changed payload conflicts. |
| New REST `GET /v1/rooms/{roomId}/updates` | `cursor?: string` → `{items: Update[], cursor, viewReset?: boolean}` | Authorize at read time. On stale cursor or audience reset fetch current scoped snapshot. Presence has independent expiry. |
| New REST `POST /v1/sessions/{id}/handoffs/{offerId}/accept` | `{commandId, expectedVersion: integer}` → `{sessionId, sessionVersion, controllerId, ownerId}` | Intended recipient, live scope and current offer. Competing accepts serialize. Stale or unsafe checkpoint returns conflict with a permitted next step. |
| New REST `POST /v1/actions/{id}/confirm` | Envelope above → `{actionId, state, receiptId?: ID}` | Derive publisher from authenticated invocation. Verify the approved revision and audience. Contending requests claim once. A result in unknown state must never cause an automatic duplicate. |
| New internal `Start / Inspect / Stop / Report` | `{runId, taskId, attempt, bundleRef, limits}` on start. Reports include `{runId, attempt, reportId, checkpointRefs}`. | Authenticated per-run supervisor authority. Start dedupe by run ID. Structured positive stop evidence. Current attempt and immutable reports checked server-side. |

Use `400` for invalid shape, `401` for absent identity, a safe denied or missing response for inaccessible resources, `409` for stale state/key conflict and `429` for rate limits. Set per-workspace concurrency, token and egress budgets. Exact quotas are validation inputs. Errors identify authorized corrective action and omit private titles, paths and payloads.

### Invariants across modules

- A request’s actor comes from verified identity. A model and an incoming event cannot assign themselves a role. Child work can only use the subset of authority its dispatch actually granted. Organization membership alone never releases private material.
- A revision, approval and dispatch reference the same exact payload and audience. Hold/revocation/transfer and the local dispatch claim serialize on the authoritative records. Define claim as the point where a send is committed to one connector attempt. The connector rechecks the live invocation and margins before outbound I/O. A local claim cannot atomically commit an external Jira result. Revocation after dispatch can restrict visibility and further actions.
- Task completion, artifact approval and external receipt are independent. A task’s completion condition explicitly says which of these it needs. Keep accepted findings available for authorized review while an unrelated write remains uncertain.
- Current state is read from authoritative records. Cache, summary, full-text index, event stream and model output each have an identified stale path. When exact approved state is required, read its current head directly.
- A committed update and its durable event are recorded together. Jobs and events tolerate redelivery. A consumer applies an event once per effect identity and reauthorizes any resulting read or action. Keep connector sends in a separate claimed-action protocol, so event replay can restore UI without replaying Jira writes.

## Architecture decisions for review

| ADR | Problem, alternatives and evidence | Recommendation, downside and revisit criteria |
| --- | --- | --- |
| A01 · Topology | Room, task and authorization updates share transactions. A single undifferentiated process exposes the API to worker crashes and resource use. Microservices or a Forge-only backend add deployment and coordination surfaces. Shopify gives an operational precedent for modular boundaries inside one application. | **One logical workspace core with separate supervised execution.** Keep the possibility of moving a module across a service boundary. Shared DB failures affect the workspace. Revisit if tenant isolation, independent scaling, regions or team ownership require a separate service. Medium confidence from design review. Runtime and load tests pending. |
| A02 · Canonical state | Harness/Markdown as the database keeps local authoring easy but leaves execution and approval races unresolved. Full event sourcing offers broader replay at higher migration, redaction and projection cost. PostgreSQL can couple typed state with revision and outbox records. | **Typed state and versioned Markdown with atomic writes and an event outbox.** External sources can own linked files explicitly. Database maintenance and schema migrations are real costs. Revisit if production contention, retention or replay requirements exceed this design. High confidence in the demonstrated SQL mechanics, medium in workload fit. |
| A03 · Recovery | Timeouts help detect stalls. Temporal documents that work may still execute after a timeout. Chubby supplies a precedent for rejecting stale writes. Parallel speculation violates D18. | **Positive stop confirmation and guarded attempt handover.** Unreachable workers can delay recovery. Revisit the execution platform if it cannot provide positive termination. Changing the one-worker guarantee would require product review. Medium confidence in design, controlled-run proof pending. |
| A04 · Provider boundary | Forge-hosted UI and a Remote call can attach platform identity. Running the workspace inside Jira simplifies first entry but makes collaboration depend on the host. Direct worker Jira access spreads permission and credential state into the harness. | **Forge as entry and identity adapter, Koinos as authority for shared work, connector as authority for provider calls.** Remote hosting, install scopes and quotas add dependencies. Revisit after two-site installation, runtime timing and distribution validation. Medium confidence from docs and source. |
| A05 · First product surface | Personal-first provides guided orientation. Workspace-first gives a returning person a scan of active work and supports human-only collaboration. Original research favors progressive complexity. Slack supplies a precedent for separating agent-facing threads from shared activity. | **Workspace home with rooms, active work and a personal-agent entry.** Keep it a product proposal. Compare how quickly users find a blocker or resume yesterday’s work. Low confidence pending user evaluation. [Slack Agent View](https://docs.slack.dev/changelog/2026/06/30/agent-messages-tab/) |

Further subsystem ADRs appear in the companion designs. Each candidate preserves existing product decisions. The technical boundaries can be approved even while exact storage vendors and protocols remain open.

## What changed under challenge

| Starting assumption | Counterexample or evidence | Refinement |
| --- | --- | --- |
| A global increasing event ID can be a resume cursor. | The PostgreSQL experiment observed ID 2 before the transaction that owned ID 1 committed. A reader advancing to 2 lost ID 1. | Scope replay to a commit-ordered stream with a serialized cursor, or use a delivery protocol with explicit gap handling. Never infer commit visibility from identity allocation. |
| A single current attempt row provides single-worker execution. | A stopped heartbeat and a timed-out activity can coexist with a live original worker. Duplicate restart commands can also launch two copies of the replacement. | Confirm the original stopped, use idempotent start by durable run identity and reject stale results. |
| A successful local dispatch claim or missing read can establish Jira delivery. | The connector can lose the reply after Jira commits. A reader may lack access or see incomplete results. | Treat outcome as unknown until receipt or verified read. Use D19 for unresolved status. |
| Current room access is enough for every worker and outgoing audience. | A room can include mixed roles, a private source can release only a conclusion and Jira readers can change. | Authorize retrieval, compilation, release and dispatch separately. Refresh recipient-visible data at the relevant transition. |
| A dedicated workflow engine or graph database is needed to prove durability and memory. | The current workflows use bounded state transitions, explicit dependencies and one authority store. A larger engine still needs permission handling and external write reconciliation. | Start with bounded relational queries and persisted jobs. Measure the thresholds that justify broader infrastructure. |

### Related systems and what can transfer

| System evidence | What to learn or reuse | Limit for this decision |
| --- | --- | --- |
| Slack documents agent threads and direct conversations. OpenAI piloted shared group chats with memory kept separate and later announced retirement of that surface. [Slack agent messaging](https://docs.slack.dev/changelog/2026/08/20/agent-updates/) · [OpenAI group chat introduction](https://openai.com/index/group-chats-in-chatgpt/) · [OpenAI retirement announcement](https://help.openai.com/en/articles/12703475-retiring-group-chats-in-chatgpt) | Let simple messages stay simple, attach agent work to the initiating thread, and give private sessions an evident boundary. | Product behavior and lifecycle reports. They give no evidence of the best home screen or whether durable room work improves retention. |
| Band documents mention-driven room delivery, REST/WebSocket adapters and an MIT SDK. Ando documents agents as workspace members and routes some work to locally connected coding agents. [Band architecture and routing](https://docs.band.ai/understand/how-band-works) · [Band adapter overview](https://docs.band.ai/understand/overview) · [Ando agents](https://www.ando.so/agents) | Explicit targeting is a useful default. Keep native protocol events typed and provider-neutral. Treat an external agent as an independently authenticated participant if interoperability advances. | Mandatory mentions would change Koinos human room chat. Public integration docs establish behavior and interfaces. A vendor queue still needs separate evaluation of retention, canonical state and audience guarantees. |
| Kylon describes shared context, source references, workflows and room agents. Taskade describes projects, agents and automations as app building blocks. [Kylon platform description](https://kylon.io/solutions/ai-agent-platform) · [Taskade product description](https://www.taskade.com/) | Users can reason about work through artifacts, sources and run history. Carry those links in Koinos’s native task experience. | First-party product claims. Their internal authority, isolation and recovery designs are unverified here. They are product comparisons rather than dependencies. |
| Letta documents persistent agent memory and shared or read-only memory blocks. LangGraph documents checkpointing at graph node boundaries. [Letta memory blocks](https://docs.letta.com/v1-sdk/memory/memory-blocks) · [LangGraph workflow design](https://docs.langchain.com/oss/javascript/langgraph/thinking-in-langgraph) | Separate durable agent identity from any run. Keep an explicit checkpoint boundary. Letta-style individually owned memory can be one authorized input source. | An agent’s memory block or workflow checkpoint does not express Koinos ownership, release or provider delivery. Reuse should stay behind those contracts. |

The original comparison leads include Buzz/Block, marketplace strategies and other agent frameworks. Direct product testing and comparable commercial terms remain open. The design depends on the source-verified runtime, database and provider mechanisms in the companion chapters.

### Capabilities through the MVP and later evolution

| Surface | Proposed demo proof | Preserved direction and seam |
| --- | --- | --- |
| Home, rooms, personal sessions, identity | Multi-account room, invite/decline or entry, private fixture and return after restart | Multiple projects and houses, personal agents, guest links and cross-organization work through explicit membership. Validate check-in flows, privacy copy, mobile and accessibility. |
| Agent and room work | Shared room agent, one delegated check, visible evidence, bounded background watcher | Temporary specialists, bring-your-own agents, privately negotiated answers, richer attention policy and bounded research branches. Provide external versions of the task, context and capability contracts only after independent identity and isolation evidence. |
| Authority and context | Current vs superseded decisions, audience-specific answer, hold and both handoff types | Organization-wide policy, multi-approver rules, memory review, temporal queries, rationale graphs and project replay. Preserve decision revisions and access-filtered provenance while researching opt-in extraction and history retention. |
| Artifacts and integration | Versioned Markdown draft and one Jira comment under the actual publisher | Collaborative code and documents, real-time character editing, Confluence, Bitbucket, Rovo and other providers. Add provider-specific authority and reconciliation contracts. Review provenance and sandbox safety for imported artifacts. |
| Service and business operations | Limited synthetic workload with inspectable logs and budgets | SSO, residency, abuse response, billing, reputation, marketplace and cost attribution. Keep metrics and entitlement logic separate from access control. Establish retention and operational commitments before real customer workspace data. |

### Restore and upgrade boundary

On restore, pause provider sends and isolate previous workers before trusting restored attempt numbers. Use a deployment generation that persists outside the rewound timeline or is freshly assigned by the hosting authority. Reconcile recent connector actions using provider receipts, and reapply deletion and revocation obligations before reopening. Upgrade schema and adapter versions through compatibility checks. Drain or confirm stops before switching incompatible runtime versions. Keep archived evidence attributable to the original worker and input versions. [Independent restore review](04-REVIEW-AND-VALIDATION.md) · [PostgreSQL backup and continuous archiving](https://www.postgresql.org/docs/18/continuous-archiving.html)

## Evidence and review decisions

The isolated PostgreSQL 18.7 experiment used a disposable Docker container with its network disabled. Eight independent clients produced one dispatch claim and one outbox row. A stale epoch produced zero rows. A deliberately delayed commit reproduced the sequence-cursor hole, and a locked room head allocated visible room events in order. This is evidence for those SQL patterns. Workload sizing, failover, browser/Forge isolation, provider limits and end-to-end outcomes require separate tests. [Reproducible probe](experiments/postgres_concurrency.py) · [PostgreSQL transaction isolation](https://www.postgresql.org/docs/18/transaction-iso.html) · [Transactional outbox guidance](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html)

| Joint decision | Proposed starting point | Evidence to resolve it |
| --- | --- | --- |
| Approve the domain model and product entry | Workspace-first, one default shared session per room in Codegeist, personal agent always accessible. | Walk through an empty workspace, private invitation, open room, task and next-day return with people. |
| Approve the minimum demo slice | Three accounts, a Checkout room and private evidence fixture, both handoff types, one approved Jira comment. | Run it on an independent Jira site. Decide whether the original wider Frontend/Backend scenario belongs in the live presentation. |
| Approve the logical deployment boundary | One workspace backend, Postgres, supervised runtime, Forge at the edge. | Verify runner stop/resume, two-site identity, and short UI requests under load. |
| Resolve permission ownership and data policy | Explicit room authority for invites and transfers, designated disclosure owners, defined retention by data class. | Agree which authority can grant access and retention acceptable for private content, model providers and backups. |
| Select the harness and runtime after proof | OpenCode as leading candidate under D07 with a clean scoped resume path. | Run the validation set against the pinned release and compare Pi where OpenCode cannot meet lifecycle constraints. |

Architecture review precedes formal implementation planning. The validation chapter specifies what needs to be proven and how to measure it.
