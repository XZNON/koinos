# Use cases, lifecycle and the missing subsystems

December 3, 2026 · Second architecture pass · Proposed for joint review

This chapter completes the first architecture package ([01](01-ARCHITECTURE.md)–[04](04-REVIEW-AND-VALIDATION.md)). It adds a numbered use-case inventory, traces the flows the package did not design, and specifies five subsystems the vision and decisions require but the package left implicit: participation routing, daemons, decision capture, the model gateway, and notifications. Intelligence mechanisms for each judgment are analysed in [06 · Intelligence and decision models](06-INTELLIGENCE-AND-DECISION-MODELS.md). Consolidated ADRs, the requirement traceability matrix, the revised MVP cut and the decisions awaiting approval are in [07 · Review, ADRs and decisions](07-REVIEW-ADRS-AND-DECISIONS.md).

**Status vocabulary used in chapters 05–07.** *Approved* cites a decision in the [decision log](../DECISIONS.md). *Verified* means a primary source or code was read. *Measured* means an experiment in this repository produced the number. *Judgment* is an engineering recommendation without direct evidence. *Assumption* is relied on and still unverified. *Open* needs a product decision.

## 1. What Koinos is, in one page

Koinos is a persistent workspace in which people and agents share rooms, delegate and track work, keep decisions current, disclose private knowledge deliberately and act through connected tools. The room outlives every model context. The workspace keeps authoritative state, and each execution receives a fresh, scoped view of it. The product is multipurpose (D11) and graphical first (D13). Codegeist is the first demonstration (software team, Jira), due December 22, 2026.

The vision rests on seven ideas from the [original concept](../references/idea_AGENTS%282%29.md) §111 that every subsystem must preserve:

| Principle | Consequence for every subsystem |
| --- | --- |
| The room is permanent; the context window is temporary | Any agent turn can be rebuilt from durable records. No subsystem may keep the only copy of state in a model session. |
| Project state is canonical | Decisions, tasks and artifacts have owners, versions and an explicit current head. Retrieval never decides what is current. |
| Memory is structured and permissioned | Every record carries scope and audience. Derived text inherits the policy of its sources unless a release creates a new, separately governed record. |
| Agents are participants | Agents have identities, roles, grants and attributable actions. A model cannot assign itself a role or authority. |
| Humans remain in the control structure | Approval, override, interruption, takeover and transfer are first-class operations with audit. |
| Private context does not become shared context | Ask-only answers and releases replace raw access. |
| Artifacts and decisions matter more than transcript length | Compilation prefers current records over old conversation. |

Approved decisions D01–D19 are treated as fixed inputs. Where this pass recommends changing an earlier *proposal* (P01–P09 or a chapter 01–04 candidate), chapter 07 lists the change and the evidence. No approved decision is changed here.

## 2. Use-case inventory

Tier legend: **MVP** = in the proposed Codegeist build; **Seam** = the MVP must not preclude it and keeps a named interface for it; **Later** = deferred with no MVP work. The tier column is a proposal for review ([07](07-REVIEW-ADRS-AND-DECISIONS.md) §8 has the 19-day cut). "Judgment" names the intelligence operations from [chapter 06](06-INTELLIGENCE-AND-DECISION-MODELS.md#2-inventory-of-intelligence-operations) the use case depends on.

### A. Workspace, identity and membership

| ID | Use case | Primary actors | Key rules | Judgment | Tier |
| --- | --- | --- | --- | --- | --- |
| UC-01 | Install or provision a workspace (Forge install, hosted sign-up) and bind it to an organization | Admin | One workspace per installation in Codegeist; installation ID scopes all state | none | MVP |
| UC-02 | Enter the workspace: home with rooms, personal agent, assigned work and action requests | Any member | Authorized view only; presence is ephemeral | none | MVP (minimal) |
| UC-03 | Invite, accept, decline, remove a member or guest | Room authority, invitee | Membership is explicit; removal revokes on next read and subscription refresh | none | MVP (fixture-seeded) / Seam |
| UC-04 | Create projects, houses and team groupings; appoint leads | Admin, lead | Entitlement inheritance is an explicit rule, not implied by hierarchy | none | Seam |
| UC-05 | Uninstall, offboard, delete workspace data | Admin | Stop admissions, revoke, quarantine workers, reconcile in-flight actions, purge by retention class | none | Seam |

### B. Rooms and conversation

| ID | Use case | Primary actors | Key rules | Judgment | Tier |
| --- | --- | --- | --- | --- | --- |
| UC-10 | Create a shared, team, private or task room (workroom) | Member with room authority | Private rooms name members and selected agents (D02) | none | MVP (shared + one private fixture) |
| UC-11 | Join or leave a room; see presence | Member | Presence TTL; same audience rules as activity | none | MVP |
| UC-12 | People talk to each other with no agent involvement | Members | No agent activation unless addressed (§4.1) | none | MVP |
| UC-13 | Address an agent by mention, reply or selection and get an attached reply | Member, agent | Reply attaches to the initiating message; author retained | none | MVP |
| UC-14 | Two people address the same agent at once | Members, room agent | Arrival order; independent work proceeds; follow-ups use shared, room-visible context (ROOM-CHAT working agreement) | IO-20 inside the agent turn | MVP |
| UC-15 | A message implies a request without addressing anyone | Member | Default is no activation; optional suggestion chip | IO-01 | Seam (suggestion), Later (opt-in agent-forward rooms) |
| UC-16 | Return after absence: "continue from yesterday", catch-up | Member | Current state and open obligations from records, not transcript replay | IO-15 (digest) | MVP (state view), Seam (generated digest) |
| UC-17 | Search history; ask why an agent knows something | Member | Search and provenance are authorized per item | IO-17 | MVP (provenance on decisions and answers), Seam (search UI) |
| UC-18 | Receive notifications and action requests in an inbox | Member | Priority classes; D19 alert is top priority | IO-19 (none in MVP) | MVP |

### C. Agents

| ID | Use case | Primary actors | Key rules | Judgment | Tier |
| --- | --- | --- | --- | --- | --- |
| UC-20 | Define an agent: role, remit, capabilities, model policy, autonomy level; revise the definition | Room authority | Definitions are versioned; runs pin the version | none | MVP (seeded definitions) |
| UC-21 | Use a personal agent with private memory; let it act for its owner only under an explicit grant | Owner, personal agent | Personal scope is never inherited by rooms | IO-25 | Seam |
| UC-22 | Add, suspend, retire an agent in a room | Room authority | Suspend stops new work and requests active stops; retirement keeps attribution | none | MVP (add), Seam (suspend/retire) |
| UC-23 | A master spawns a scoped subagent or temporary specialist (D12) | Room master | Coordinator command creates task, authority envelope and supervised run; harness-native spawning disabled | none | MVP (one delegated worker) |
| UC-24 | Agent asks another agent (ask-only, D02) | Agents | Answer released for the asker's audience; source stays private | IO-21 assist | MVP (Backend → Checkout fixture) |
| UC-25 | Agent keeps, reviews and forgets its own memory | Agent, owner | Memory records are scoped, versioned and reviewable | IO-14 | Later |
| UC-26 | External or bring-your-own agent joins | External agent, room authority | Independent identity, trust level and isolation | none | Later (A2A seam only) |

### D. Sessions and control

| ID | Use case | Primary actors | Key rules | Judgment | Tier |
| --- | --- | --- | --- | --- | --- |
| UC-30 | Start a personal session or use the room's default session | Member | One default shared session per room in Codegeist | none | MVP |
| UC-31 | Interrupt or stop an agent mid-work ("Stop. Do not change the database") | Controller, owner | Stop request recorded first; runner confirms; conflicting tasks invalidated by the owner's decision, not by the model | IO-04 assist | MVP (stop), Seam (automatic invalidation suggestions) |
| UC-32 | Take the wheel under a lease; return, expire, revoke (D03) | Owner, recipient | One controller generation; lease grants no publication rights (P09) | none | MVP |
| UC-33 | Full transfer of a session to an absent recipient (D03, D15) | Owner, recipient | Same session ID; recompile for recipient; unconsumed approvals retire | none | MVP |
| UC-34 | Fork a session to explore alternatives | Member | New session ID, own permissions; parallel alternatives are separate deliverables (D18) | none | Later |
| UC-35 | Resume after model reset, worker crash or restart | System, master | Recompile from durable records; numbered attempts (D18) | none | MVP |

### E. Tasks and delegation

| ID | Use case | Primary actors | Key rules | Judgment | Tier |
| --- | --- | --- | --- | --- | --- |
| UC-40 | Turn a request into a tracked commitment with an owner and expected result | Member, room master | One named owner per promised result (D16) | IO-02 assist, IO-07 inside agent turn | MVP |
| UC-41 | Delegate human → team, human → person via their agent, agent → agent (D05) | Requester, team lead (human or agent) | Team acceptance within remit; personal agent commits its user only with a grant | IO-06 assist | MVP (agent → agent, human → team agent) |
| UC-42 | Master splits work into atomic tasks, one executor each (D18) | Room master | Independent pieces run in parallel; each atomic task has one live worker | none | MVP |
| UC-43 | Check an assignment's suitability (remit, skills, membership, availability) | Coordinator | Authorization and membership are deterministic; remit match may be suggested | IO-27 | MVP (deterministic), Seam (remit suggestion) |
| UC-44 | Report a blocker or missing input; wait on a dependency | Worker, master | Waiting task keeps its ID; wake on the named dependency | none | MVP |
| UC-45 | Review a result against criteria; routine sign-off (D16, D17) | Reviewer (human or agent) | Machine-checkable criteria first; disputes to the named reviewer | IO-10 advisory | MVP |
| UC-46 | Recover a failed worker after confirmed stop (D18) | Master, supervisor | New attempt only after positive stop; late results are evidence only | none | MVP |
| UC-47 | Cancel a task with running children | Owner | Cancellation is visible until children report | none | Seam |
| UC-48 | Detect a duplicate or overlapping task at creation | Creator | Suggestion only; never auto-merge | IO-05 | Seam |
| UC-49 | Link a native task to a Jira issue; reconcile Jira-side changes (P06) | Connector, master | Field-level authority; assignment is a separate explicit operation | none | MVP (link + read), Seam (inbound sync) |

### F. Context, decisions and memory

| ID | Use case | Primary actors | Key rules | Judgment | Tier |
| --- | --- | --- | --- | --- | --- |
| UC-50 | Capture a decision from conversation; approve, supersede, schedule effective time | Proposer, decision authority | A model can propose; only the scope authority approves (§4.3) | IO-02 assist | MVP |
| UC-51 | Compile context for an execution | Context Compiler | Current heads by exact lookup; authorized evidence by lexical search; manifest recorded | IO-17 (lexical in MVP) | MVP |
| UC-52 | Ask-only across a privacy boundary; disclosure owner releases an answer (D02, D14) | Requester, answering agent, disclosure owner | Release creates a new governed record; denial reveals nothing extra | IO-21 assist | MVP |
| UC-53 | Read permitted context directly | Member, agent | Same check on search, lookup, citation dereference | none | MVP |
| UC-54 | Extract memory candidates (facts, preferences, constraints) with scope | Agent, daemon | High-impact memory needs confirmation (original §48) | IO-14 | Later |
| UC-55 | Ask what applied at a past time | Member | Effective time vs recorded time | none | Seam |
| UC-56 | Inspect provenance: "why does the agent know this?" | Member | Manifest per attempt; audience-filtered | none | MVP |
| UC-57 | Continue across long history and harness compaction | System | Rehydrate obligations from records after compaction | none | MVP (by construction) |

### G. Watchers, propagation and conflict

| ID | Use case | Primary actors | Key rules | Judgment | Tier |
| --- | --- | --- | --- | --- | --- |
| UC-60 | A decision revision changes; affected tasks are marked stale and owners notified (declared dependencies) | Dependency daemon | Typed dependency links; deterministic | none | MVP |
| UC-61 | Undeclared relevance: a change in one room may matter to another (bidirectional, D04) | Relevance daemon, owners | Candidate only; disclosure decided on the source side | IO-03 | Seam |
| UC-62 | A plan or action conflicts with an approved decision; inform, warn, pause or block (D04) | Conflict daemon, policy | Deterministic hold on stale revision references; model-detected conflicts warn and may request a reversible pause | IO-04 | MVP (deterministic), Should (semantic warning on SubQ Snap, Q-08) |
| UC-63 | Hold and override with reason and audit (D04, D14) | Owner, backup reviewer | Override cannot bypass authorization | none | MVP |
| UC-64 | Prevent loops and noise; report workspace health | Daemons | Budgets, dedupe keys, causality chains | IO-22 | MVP (budgets), Later (health reports) |

### H. Artifacts and external actions

| ID | Use case | Primary actors | Key rules | Judgment | Tier |
| --- | --- | --- | --- | --- | --- |
| UC-70 | Create and edit a Markdown artifact with revisions; resolve concurrent edits | Members, agents | Guarded revisions; no character-level co-editing in MVP | none | MVP |
| UC-71 | Approve an exact revision for an audience; editorial hold (D14) | Publisher, editor | Approval binds payload digest, audience and control generation | none | MVP |
| UC-72 | Publish to Jira under the publisher's identity; reconcile unknown delivery (D19) | Publisher, connector | One claim per action; unknown never auto-retries | none | MVP |
| UC-73 | Read Jira or Confluence content under the user's authority | Connector | Fresh provider read before relying on changing fields | none | MVP (Jira) |
| UC-74 | Gate tool actions: routine proceeds, consequential needs explicit approval (D17) | Policy | Action class from the tool contract, not from a model | none | MVP |
| UC-75 | Inbound external change (Jira event) | Connector, daemons | Treat as a hint; refresh before acting | none | Seam |

### I. Permissions, security and audit

| ID | Use case | Primary actors | Key rules | Judgment | Tier |
| --- | --- | --- | --- | --- | --- |
| UC-80 | Grant or revoke access, including during execution | Authority | Revocation invalidates contexts and future actions | none | MVP |
| UC-81 | Release a derived fact to a wider audience | Disclosure owner | Release is a decision, never inferred | IO-21 assist | MVP |
| UC-82 | Untrusted content contains instructions (prompt injection) | Attacker via content | Capability boundaries enforce safety; classifiers only flag | IO-12 | MVP (architecture), Seam (classifier telemetry) |
| UC-83 | Review the audit trail | Admin, owner | Separate from telemetry; access-controlled | none | MVP (minimal) |

### J. Operations

| ID | Use case | Primary actors | Key rules | Judgment | Tier |
| --- | --- | --- | --- | --- | --- |
| UC-90 | Enforce token, cost and concurrency budgets | Model gateway, coordinator | Hard caps per workspace, room, task and daemon | none | MVP |
| UC-91 | Degrade gracefully on model-provider or Jira outage | Gateway, connector | Judgment ops fail safe ([06](06-INTELLIGENCE-AND-DECISION-MODELS.md) §10.4); conversation continues | none | MVP |
| UC-92 | Upgrade the backend, harness or model version | Operator | Pin versions per attempt; drain or stop before incompatible switch | none | Seam |
| UC-93 | Back up, restore, retain and delete | Operator | Restore isolates old runtime; deletion re-applied after restore | none | Seam |
| UC-94 | Observe the system (traces, metrics, cost) | Operator | No prompts or private bodies in shared telemetry | none | MVP (minimal) |

## 3. Interactions that cut across use cases

Independent designs for these use cases can be individually sound and still collide. The pairs below were traced explicitly. Each row names the invariant that keeps them consistent and where it is enforced.

| Interaction | Collision | Invariant and enforcement point |
| --- | --- | --- |
| UC-14 queueing × UC-31 stop | Asha stops the agent while Ben's request is queued behind hers. | Stop applies to the session's current run and to queued requests from the stopping principal only. Ben's request stays queued with a visible status. Enforced in the reply-request queue. |
| UC-32 lease × UC-72 publish | Casey holds the lease and clicks Send. | Control generation never confers publish rights (P09). The dispatch claim checks the publisher grant separately ([04](04-REVIEW-AND-VALIDATION.md) finding 1). |
| UC-33 transfer × UC-46 recovery | Transfer happens while a worker is in recovery. | Transfer waits for the checkpoint; recovery keeps the task ID; recompilation for the new owner happens before the next attempt starts. Enforced by the session's safe-checkpoint precondition. |
| UC-60 stale decision × UC-45 routine sign-off | QA signs off evidence that was produced against build 42 after build 43 became current. | Sign-off compares the evidence's input revision with the current head of each declared dependency at commit. A mismatch makes the sign-off a conflict, not a completion. Enforced in the review command. |
| UC-61 relevance × UC-52 privacy | A relevance daemon notices that a private Backend discussion matters to Frontend. | Daemon output may only be delivered to principals who can see the source item. Otherwise the suggestion goes to the source room's disclosure owner ("This may affect Frontend · share?"). Enforced by the daemon output check (§4.2). |
| UC-24 agent asks × UC-64 loops | Two agents keep asking each other for clarification. | Each delegation and ask carries a causality chain with depth and round budgets; exceeding them escalates to the master's human owner. Enforced in the router (§4.1) and coordinator. |
| UC-50 decision capture × UC-14 concurrent chat | Two people "decide" contradictory things in quick succession. | Decisions commit against an expected head revision; the second approval conflicts and is shown to both. Enforced in the decision command. |
| UC-80 revocation × UC-51 compiled context | Access is revoked after context was compiled and while the worker runs. | Policy epoch on the manifest; revocation stops or quarantines the run and blocks its outputs until recompiled ([02](02-DATA-CONTEXT-AND-AUTHORIZATION.md) step 5). |
| UC-91 model outage × UC-62 conflict check | Provider is down when a consequential action reaches the gate. | Deterministic gates (authority, hold, stale revision) still run. Semantic conflict checks are advisory and fail open with a visible "conflict check unavailable" note; they never gate an action alone ([06](06-INTELLIGENCE-AND-DECISION-MODELS.md) §4). |

## 4. Subsystems the first package left implicit

### 4.1 Participation router

**Problem.** The original concept warns that a room where every agent answers every message is unusable (§14, §40, §64). The first package queues explicit requests (ROOM-CHAT) but does not say who decides *whether* any agent responds, which agent, and how agent-to-agent traffic is bounded.

**Recommendation (Judgment, informed by chapter 06 experiments).** A deterministic router in the workspace core. It decides activations from structure the UI already captures. Model-based routing is not needed for the MVP because each room has one room master (D18) and the composer makes addressing explicit. Measured afterwards, a hosted decision model (SubQ Snap) caught 25 of 26 unaddressed requests with 3 wrong activations in 91 ([06](06-INTELLIGENCE-AND-DECISION-MODELS.md) §6.1), so opt-in *agent-forward* rooms are the first post-MVP judgment (Q-05).

| Order | Rule | Activation |
| --- | --- | --- |
| R1 | Message in a personal session or a 1:1 private room with an agent | That agent |
| R2 | Explicit address: @mention, reply to an agent message, or agent selected in the composer | Each addressed agent, capped at three per message |
| R3 | Reply in a thread where an agent is waiting for this person's input (task state `waiting_for_input` names the person and the question message) | The waiting agent |
| R4 | Task lifecycle event: offer, assignment, dependency resolved, review requested | The task's assignee or master |
| R5 | Room configured *agent-forward* (single-purpose workroom) | Room master, which may decide inside its own turn to stay silent |
| R6 | Anything else | No activation. The message is room history, visible to the next compilation and to daemons as an event. |
| R7 (Seam) | Implicit request detected by IO-01 | Show the author a one-tap "Ask Checkout Agent?" suggestion. Never auto-reply in shared rooms without a measured precision target. |

Activations become durable *reply requests* processed in arrival order per session (ROOM-CHAT).

**Agent traffic.** An agent's chat message never activates another agent. Agents reach each other only through the typed `ask` and `delegate` tools of the turn contract (§4.7). This removes conversational ping-pong as a failure class instead of bounding it. Every `ask`, `delegate` and resulting turn carries `root_request_id`, `cause_id` and `hop`. Defaults proposed for testing, taken from the independent review because they are tighter than this chapter's first draft: delegation depth ≤ 2, at most 3 `ask` calls per task, at most one open `ask` per agent pair per task, and a per-task token budget enforced by the model gateway (§4.4). Exceeding any limit converts the next step into an escalation to the task's accountable owner (D16).

**Who may instruct.** Activation is not authority. When a session is under a lease or owned by someone else, an addressed message from a non-controller gets a *read-only turn*: the agent may answer, but the turn's tool grant excludes task creation, delegation and draft edits in that session (§4.9).

**Rejected alternatives.** A per-message relevance score for every agent (original §40) costs one judgment per agent per message, produces visible false activations, and only pays off in rooms with many peer agents and no master. LLM speaker selection as in group-chat frameworks adds latency to every message and the same reliability questions as IO-01 (chapter 06). *Revisit* if user testing shows people expect unaddressed replies, or if rooms routinely host several peer agents without a master.

### 4.2 Daemons (lightweight system agents, D07)

**Problem.** D04 and D07 call for watchers and other non-interactive agents in a separate lightweight class. The first package describes what watchers do but not what a daemon *is* at runtime, which authority it holds, or how it is bounded.

**Recommendation (Judgment).** A daemon is a versioned, declarative definition executed as an idempotent function in the core's background worker pool. It is not a harness, holds no tools and keeps no model session.

```text
DaemonDefinition {
  id, version, scope_ref            # bound to one room or project
  principal_id                      # system principal; reads use the same Check() as people
  subscriptions: [ {event_kind, filter} ]
  handler: "dependency" | "relevance" | "conflict" | "delivery_reconcile" | "digest" | ...
  judgment_ops: [ IO-xx refs with version ]      # optional, chapter 06
  allowed_outputs: [ notice | mark_stale | open_reevaluation | request_hold | propose_candidate | digest_item ]
  budgets: { events_per_min, judgments_per_hour, tokens_per_day, fanout_per_event }
}
```

**MVP simplification.** The MVP *Must* daemons are deterministic; the advisory conflict checker below is a *Should* item if Q-08 is approved. The dependency watcher runs *synchronously inside the decision-approval transaction* as a SQL rule over context manifests and draft `based_on` references (§4.8), so it needs no event consumer at all. Delivery reconciliation, lease expiry and agent turns run from one `job` table claimed with `FOR UPDATE SKIP LOCKED` and a unique `dedupe_key`, the pattern already exercised in [experiments/postgres_concurrency.py](experiments/postgres_concurrency.py). The general daemon runtime below is the Seam design; it adopts the outbox from chapter 01 only when a second asynchronous consumer exists.

Execution per event (Seam): claim from the outbox → match subscriptions → load the minimum authorized inputs → deterministic filtering → optional judgment calls through the model gateway → write outputs in one transaction keyed by `(event_id, daemon_id, daemon_version, target)` so redelivery is a no-op. Every output is authorized against its *recipient*. If the recipient cannot see the source, the daemon writes the suggestion to the source scope's disclosure owner instead.

| Daemon | Trigger | Mechanism | Output | Tier |
| --- | --- | --- | --- | --- |
| Dependency watcher | Decision or artifact revision becomes effective | Dependency index derived from context manifests and draft `based_on` references (no hand-maintained links) | Mark dependent attempts and drafts stale, notify owner, make the dispatch gate refuse drafts based on a superseded revision | MVP (synchronous SQL rule) |
| Delivery reconciler | Action enters `unknown` | Provider read under an authorized identity | Posted, still unknown with D19 alert, or discrepancy for review | MVP |
| Recovery monitor | Missed heartbeat, runner state change | Supervisor inspect | Recovery record for the master (D18) | MVP |
| Conflict checker | New plan, proposal or pending action in a scope with approved decisions | Candidate decisions by scope and key, then IO-04 | Warning to author and decision owner; reversible pause request only where policy enables it | Should (Q-08): SubQ Snap per decision pair, P(conflicts) ≥ 0.95, warning only |
| Relevance watcher | Approved decision, status update or artifact revision | Permitted targets, IO-03 | Notice to target, or share suggestion to source owner | Seam |
| Digest | Schedule or return after absence | Deterministic selection of changes; optional IO-15 summary | Catch-up card | Seam |

**Failure semantics.** A daemon that fails or exceeds its budget leaves its events unclaimed or marked `skipped_budget` with a visible room-level indicator. Because no daemon is the only path to correctness (authority, holds on stale revisions and dispatch checks are enforced by commands), a stalled daemon degrades freshness of notices, not safety.

### 4.3 Decision capture

**Problem.** The design stores decisions with authority and versions (P01, [02](02-DATA-CONTEXT-AND-AUTHORIZATION.md)) but never says how a decision gets out of a conversation. The original concept wants extraction (§48) and warns against agents mutating shared memory (§7).

**Recommendation (Judgment).** Two entry paths and one commit path.

1. A person selects a message and chooses **Record decision**, or an agent issues a typed `proposeDecision(scope, key, value, rationale, source_refs, effective_from?)` command from its turn. Optionally, IO-02 marks messages that look like decisions with a subtle **Record?** affordance (Seam).
2. The proposal is a `proposed` revision with provenance. It never changes the current head.
3. The scope's decision authority approves, rejects or edits. Commit checks the expected head revision. Watchers fire on effective time.

A proposal from an agent and an approval by a human are separate records, so the audit trail answers "who decided" without inference. The decision key namespace (for example `checkout.api.retry_idempotency`) is chosen at proposal time from existing keys in scope, with a new key requiring the authority's confirmation. Key suggestion is a retrieval problem (IO-17), not a generative one.

### 4.4 Model gateway

**Problem.** Agents, daemons and judgment operations all call model providers. The first package keeps connector credentials out of workers but is silent on model credentials, budgets, provider outages and data handling.

**Recommendation (Judgment).** A small module in the core that is the only holder of model-provider credentials.

| Responsibility | Contract |
| --- | --- |
| Credentials | Workers and the harness receive a per-run, short-lived gateway token, never a provider key. The pinned OpenCode release must be configured with the gateway as its provider base URL (to be verified in G2). |
| Budgets | Check and reserve tokens or spend per workspace, room, task, daemon and run before the call; reconcile actual usage after. Hard stop on exhaustion with a visible reason. |
| Routing | Static per caller: each agent definition and each judgment op names its model and effort. No learned router in the MVP ([06](06-INTELLIGENCE-AND-DECISION-MODELS.md) §3.3). |
| Resilience | Timeouts, bounded retries at one layer, circuit breaker per provider, optional per-op fallback model, kill switch. Provider 429 and 5xx responses surface as a typed `provider_unavailable` signal. The supervisor *pauses* the affected attempt with backoff and the UI shows "Agent unavailable, retrying"; it does not start D18 recovery, which would re-send the whole compiled context on every restart. |
| Spend ceilings | Hard caps per attempt, per task, per installation per day and globally, because any Jira site can install the app and every turn bills the operator's provider account. Caps are enforced before the call, not reconciled after. |
| Stop evidence | Revoking a run's gateway token is immediate and observable. For a worker with no other tools or credentials, "abort acknowledged or process exited, plus token revoked" is proposed as the MVP form of positive stop (see decision Q-03 in chapter 07; D18 requires confirmed stop and the user decides whether this qualifies). |
| Records | Usage, latency, cost, model version and request ID per call, linked to run or decision record. Prompt and completion bodies are excluded from shared logs and retained only under the data class policy. |
| Data handling | Each provider entry carries its retention and training terms; workspaces can restrict providers by data class. Judgment ops reach decision-model providers (SubQ Snap first, a second System One provider as fallback) only through the gateway. |

### 4.5 Notifications and inbox

Durable `notification(principal, priority, kind, subject_ref, reason, created_at, read_at, resolved_at)` records written in the same transaction as the triggering change. Priorities: **P0** uncertain external delivery (D19) and security events; **P1** approval or action requested, blocker on an owned task, hold on one's own pending action; **P2** mentions, assignment changes, task completion; **P3** digests and suggestions. Routing is deterministic. A notification never carries content the recipient cannot read; it references the subject and is authorized on open. Ranking within a priority by a model is Later.

### 4.6 Agent definitions and personal agents

`AgentDefinition(id, version, kind = room_master | specialist | personal | daemon, owner?, role, remit, capabilities[], model_policy{model, effort, budgets}, autonomy_level 0–4, memory_scope, trust_level)`. Autonomy levels follow the original concept §63 (0 respond when addressed … 4 external actions under policy). A run pins the definition version. A personal agent's memory lives in the owner's private scope. It can act for its owner in a room only through an explicit, revocable `represent` grant, and its outputs follow the same release rules as any other private source.

**MVP form.** Seeded YAML definitions: name, role, team, `accepts: [task_kind]`, model policy, tool grant, room roles and system prompt. Suitability (D05, MVP-SCOPE step 1) is the deterministic check `task.kind ∈ agent.accepts ∧ agent.team = task.team`; on no match the offer is queued for the team lead instead of accepted. Remit or skill *similarity* is a Seam suggestion (IO-27). Room and project direction (D10) is a pinned, versioned Markdown record that the compiler always loads into its reserved budget.

### 4.7 Agent turn contract and the Koinos tool bridge

**Problem.** Chapters 01–03 specify the envelope around agent work (fences, claims, supervision) but not the turn itself. With shell, plugins and MCP disabled in the worker ([03](03-RUNTIME-AND-INTEGRATIONS.md) §2), the harness has no channel to call Koinos during a turn, so delegation (D05, D12), ask-only (D02), evidence lookup and progress reports are impossible, and agent-issued commands have no idempotency key. The independent review ranks this critical (R4 F1).

**Recommendation (Judgment; validation gate G7 in chapter 07).**

| Element | Contract |
| --- | --- |
| Triggers | Reply request (addressed message, §4.1), task offer or assignment, dependency notice, recovery direction, timer. Each becomes one row in the `job` table. |
| Run | Every trigger produces one *run* with its own `run_id`, fenced by the attempt number. A chat reply is a run attached to a reply request; task work is a run attached to a task attempt. Both use the same path, so recovery, stop and budgets behave identically. |
| Context | The Context Compiler is the only context authority. Each run starts a **fresh harness session** seeded with the compiled context and, for task attempts, the last checkpoint. Harness transcripts are stored as evidence of the run and never fed back into a later run. This prevents a superseded decision in old harness history from competing with the current head (R4 F5; MVP-SCOPE's "current rather than superseded state after restart"). D03's requirement that sessions carry history and working context is met by the Koinos conversation, checkpoints and working records, which are recompiled; it does not require reusing harness transcripts. |
| Tool bridge | One Koinos MCP server is the *only* tool source enabled in the harness. It authenticates with the run's short-lived token. Proposed tools: `get(ref)` for authorized records and evidence, `reply(text)`, `save_draft(artifact, base_rev, body)`, `propose_decision(scope, key, value, rationale, refs)`, `delegate(brief, assignee, criteria)`, `ask(agent, question, audience)`, `report(result, evidence_refs)` and `request_input(person, question)`. |
| Authority | Each tool call becomes a typed command checked by the same authorization as a human command, as the run's principal *and* within the triggering person's authority. The tool grant is computed per run from the agent definition, the room roles and the control state (§4.9). The model cannot widen it. |
| Idempotency | Command key = `(run_id, tool_call_seq)`. A restarted run that replays the same call sequence produces no duplicate task, delegation or ask. Calls from a fenced (stale) attempt are rejected. |
| Limits | Per-run token budget and wall-clock limit through the model gateway; `ask`/`delegate` limits from §4.1. |
| Output | Free text goes only to `reply` or `save_draft`, both bound to an audience fixed at compile time (§4.8). Publication to external tools is never a tool; it remains the human approval and dispatch path in [01](01-ARCHITECTURE.md). |

**Cold path.** Container start plus harness boot plus model latency on every chat message is unmeasured and may be too slow for chat. The proposal is a warm harness process per installation with a fresh session per run, measured at gate G7. If OpenCode cannot run with exactly one MCP server enabled while shell, plugins and native subagents are off, the fallback is structured-output-only turns whose typed results the core applies after the turn. That loses mid-turn `get` and `ask`, so the demo script would change. A lighter non-harness path for chat replies would contradict D07's single harness and is listed as an alternative only (chapter 07 Q-04).

### 4.8 Information-flow invariant and release modes

**Problem.** The first package relies on a human release for every cross-scope answer (01, 02). "Recorded policy" is undefined. Anything autonomous would silently rely on the model judging what is safe to say, which is exactly the judgment chapter 06 shows cannot be trusted against injection or inference leaks. Read literally, the design makes D02's ask-only collaboration and the vision's personal-agent federation impossible without a click per answer, in tension with D17 (R4 F2).

**Invariant I-1 (proposed as normative).** *Every source compiled into a run's context must be readable by every member of that run's output audience, or be a release record whose audience includes that output audience.* The output audience is fixed when the run is compiled and cannot be changed by the model. A model therefore never holds information it is not allowed to say. Leak prevention is a property of compilation, not of the model's discretion.

This makes the best implicit property of the first design explicit: the Checkout comment cannot leak Backend's private discussion because that discussion is never compiled into the Checkout run.

| Release mode | How information crosses scope | Model's role | Tier |
| --- | --- | --- | --- |
| R1 · Human release | The disclosure owner approves an exact answer revision for an audience (existing D14 pattern). | Drafts in the source scope; does not decide release. | MVP |
| R2 · Typed declassifier | A deterministic function whose *output schema is the disclosure*, enabled by a standing grant from the owner. Examples: `freebusy(window) → [slot]`, `released_field(decision_key) → value` for a decision key the owner marked project-public, `exists(task_ref) → bool`. The raw private record is never compiled into the asking run. | Phrases the typed result for the room. | Could (calendar demo) / Seam |
| R3 · Owner-approved private draft | The agent drafts in its owner's private scope with full private context; the owner approves the exact text to publish. | Drafts with private context, but cannot publish. | Seam |

Free text produced from private context into a broader audience is forbidden except through R3. A model-based "leak check" (IO-21) may be added as defense in depth on R1 and R3 drafts, never as the gate.

**Publication supersession (R4 F8, decision Q-02).** When the source decision behind a release is superseded, the release is not silently left valid, because that is the stale-state failure the MVP must disprove. The proposed rule: recipients see "Source updated · re-release pending", which discloses *that* a change happened but not its content, and the disclosure owner gets a P1 prompt to release the new revision. Revealing the fact of change is a disclosure policy choice that needs approval.

**Dependencies.** The dependency index is derived from data the design already records: the source revision IDs in every context manifest and the `based_on` references of every draft revision. Nobody maintains dependency links by hand. Overriding a stale-dependency hold is a separate grant (`override_stale`), exercised with a recorded reason, reusing the D14 pattern. The MVP covers declared and manifest-derived dependencies only; inferred semantic impact (D04's wider reading) is Seam, and this scope reduction needs explicit acknowledgment (Q-08).

### 4.9 Sessions and control in shared rooms

**Problem.** "One default shared session per room" ([01](01-ARCHITECTURE.md)), leases that "change steering", queued concurrent turns and "safe checkpoint" are each defined in isolation, and together they contradict each other (R4 F4). Approvals also bind to the control generation that leases increment, while leases are supposed to preserve approvals (R4 F11).

**Recommendation (Judgment).**

- **Ownership.** A room's default session is owned by the room-lead *role*, not by a person. Personal sessions are owned by their person. Full transfer (D03) changes the owner of a personal session or of a task; for a room session it reassigns the lead role.
- **Control.** Control is the right to issue instructions that create or modify tasks and working drafts in the session. The owner holds it unless a lease grants it to someone else. Everyone else addressing the agent gets read-only turns (§4.1).
- **Multiplicity.** A session is the Koinos record (conversation, tasks, drafts, checkpoints). Runs are many and short. A lease controls which person's messages can produce mutating runs; it does not stop runs that are already executing.
- **Safe checkpoint.** No attempt of the session's tasks is in `starting`, `running` or `stopping`, and no action is in `dispatching`. Accepting a full transfer at an unsafe point waits, or offers "cancel running work", and the session shows `transfer_pending` meanwhile.
- **Lease expiry during a run.** The run finishes, but any draft-changing command it issues after expiry is rejected by the control-generation check and returned to the agent as a conflict.
- **Approvals.** Remove `session_control_generation` from approval records. Approvals hold `(publisher, revision_id, target, audience_ref)`. The full-transfer transaction retires pending approvals explicitly, satisfying D15, and a lease leaves them intact as SESSION-HANDOFFS proposes. If a guard is still wanted, use a separate `ownership_generation` that only full transfer increments.

## 5. End-to-end flows not covered by chapters 01–04

Each flow names the components it crosses and the point where intelligence (as opposed to deterministic logic) is used. Flows already specified elsewhere are referenced: room request to Jira comment ([01](01-ARCHITECTURE.md#cross-room-release-and-external-send)), worker recovery ([03](03-RUNTIME-AND-INTEGRATIONS.md#2-execution-and-supervision)), session handoffs ([SESSION-HANDOFFS](../SESSION-HANDOFFS.md)), delivery recovery ([CODEGEIST-HANDOFF-FEASIBILITY](../CODEGEIST-HANDOFF-FEASIBILITY.md#when-jira-receives-a-comment-and-its-reply-goes-missing)).

### 5.1 A message in a shared room

```mermaid
sequenceDiagram
    participant A as Asha (browser)
    participant API as Workspace core
    participant R as Participation router
    participant Q as Reply-request queue
    participant C as Context Compiler
    participant G as Model gateway
    participant W as Room master run (fresh harness session)
    A->>API: POST message {commandId, text, mentions, replyTo}
    API->>API: Authorize, store message, outbox event (one transaction)
    API-->>A: Receipt with server order
    API->>R: Route(message)
    alt Explicit address or waiting-for-input match
        R->>Q: Enqueue reply request (arrival order)
        Q->>C: Compile for (agent, request, author audience)
        C->>W: Bounded context + manifest
        W->>G: Model calls (per-run gateway token, budget)
        G-->>W: Completions
        W->>API: Tool bridge calls: get / reply / save_draft / delegate (key = run_id, seq)
    else No activation
        R-->>API: None (message stays history; daemons may observe)
    end
```

Intelligence used: none to decide activation in the MVP; the room master's own LLM turn interprets the request, resolves references (IO-20) and decides whether to answer, ask or create work (IO-07). The tools offered to that turn depend on whether the author holds control of the session (§4.9).

### 5.2 A decision changes while dependent work is in flight

1. Backend lead approves `checkout.api.retry_idempotency` v4, effective now. The decision command commits the new head and an outbox event.
2. Dependency watcher (deterministic) loads tasks whose input manifest cites v3 of that key, marks their inputs stale, notifies owners (P1) and requests holds on pending actions that cite v3.
3. The QA master receives a reevaluation record. Its LLM turn decides whether the running test is still valid; the coordinator stops or keeps the attempt accordingly.
4. *Should (Q-08):* the conflict checker (IO-04) asks SubQ Snap about each open draft or plan in the scope that does **not** declare the dependency, one decision pair per question, and posts a warning when P(conflicts) ≥ 0.95 ([06](06-INTELLIGENCE-AND-DECISION-MODELS.md) §6.2). Warnings name the decision and its owner; they do not block.

Deterministic coverage is complete for declared dependencies. Undeclared impact is best effort and labelled as such in the UI.

### 5.3 A personal agent answers from private context (calendar)

Ben asks the event room "Can everyone do Thursday afternoon?" Asha's personal agent holds a calendar grant.

1. The router activates nobody (no address). If the room is agent-forward, the room master may ask personal agents via a typed `ask(personal_agent, question, audience=room)`.
2. Asha's personal agent calls the `freebusy` typed declassifier (release mode R2, §4.8) under Asha's standing grant. The connector returns free slots only. No model sees the calendar, event titles or attendees, so invariant I-1 holds for the room-audience run.
3. The agent phrases "Asha is free 4:30–6 pm Thursday". Without a standing grant, the draft goes to Asha for a one-tap approval (R1) instead.
4. The room sees the released sentence attributed to "Asha's agent, released by Asha". The calendar, its titles and the negotiation stay private.

This is the original concept's federation example (§5.4, §19). It needs no model for the private computation. The LLM only phrases the answer, and the release step is policy, not inference.

### 5.4 Agent-to-agent ask with a private source (D02)

Frontend's worker needs the approved API contract. It issues `ask(backend_agent, "Current retry idempotency rule?", audience=Frontend room)`. The Backend agent compiles from Backend's scope, drafts an answer citing the approved decision revision, and the release policy for that decision key (public within project) releases it automatically. If the answer depends on restricted material, the release waits for the disclosure owner. The asker receives either the released answer with a permitted citation, "no shareable answer yet", or an access request; denial wording never reveals the private source's title or existence beyond what the asker already knows.

### 5.5 Cross-room relevance (Seam)

Backend approves a rate-limit change. The relevance watcher lists target rooms and tasks in the project that are permitted to see the decision, prefilters them lexically or by embedding similarity of their descriptions and active work, and asks IO-03 for each surviving candidate. Positive, confident results produce a notice in the target room ("Backend approved a rate-limit change that may affect *Guest checkout form*"). Uncertain results go to a weekly digest. Targets that cannot see the decision are never notified directly; the Backend owner gets "Possibly relevant to Frontend · share?".

## 6. Lifecycle state machines added in this pass

| Record | States and transitions | Guards |
| --- | --- | --- |
| Reply request | queued → running → answered / asked_back / declined / cancelled / failed | One running request per session; cancel by the requester or a stop by the controller; failure leaves a visible retry |
| Decision | proposed → approved (head) → superseded; proposed → rejected / withdrawn; approved with future `effective_from` → effective | Commit against expected head; only the scope authority approves; effective-time transition is a scheduled job that emits the same event |
| Daemon definition | draft → active ↔ paused → retired | Version pinned in every output; pausing leaves events unclaimed for catch-up or skips with a marker per policy |
| Judgment record | requested → decided / abstained / failed / skipped_budget | Each record stores op, op version, model version, input digest, output, confidence and latency ([06](06-INTELLIGENCE-AND-DECISION-MODELS.md) §10.2) |
| Notification | created → seen → resolved / expired | P0 cannot expire while its subject remains unresolved |
| Agent definition | draft → ready ↔ suspended → retired | As in chapter 01; adds model policy and autonomy level to the versioned fields |
| Session (additions to chapter 01) | active ↔ leased; active → transfer_pending → active (new owner) / active (cancelled) | `transfer_pending` while the safe-checkpoint condition (§4.9) is false; lease expiry returns control without touching approvals |
| Run | queued → starting → running → completed / failed / stopped / paused_provider | `paused_provider` on `provider_unavailable`, resumed with backoff, never counted as a D18 recovery |

## 7. Open product questions raised by this chapter

1. Should shared rooms ever let an agent reply without being addressed? The proposal says no for the MVP, with an opt-in *agent-forward* room setting. (Q-05 in chapter 07)
2. What should agent-to-agent budget defaults be, and who is notified when they trip? (Q-06)
3. Is auto-release of availability-type answers from personal agents acceptable as a default, or should every personal release need a tap? (Q-07)
4. Which daemons belong in the Codegeist demo: only the deterministic dependency watcher and delivery reconciler, or also a semantic conflict warning? (Q-08)
