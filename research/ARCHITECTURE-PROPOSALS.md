# Architecture proposals

The workspace, Context Compiler, authorization, watchers, task orchestration, harness adapter and connected providers describe logical responsibilities. The deployment topology and technology choices remain research questions.

## First end-to-end architecture discussion · December 3, 2026

**Proposed starting point.** Give Koinos one workspace backend for rooms, sessions, assignments and artifacts, with an isolated runtime for agent work. Keep the Context Compiler, task coordinator, watchers and connectors as identifiable modules. Keeping those responsibilities in one backend initially lets a room update and its task update commit together. Isolating execution lets the backend stop or replace a worker while the room stays available. The same logical architecture should support event planning, a private personal session and the software-team demo.

```mermaid
flowchart LR
    UI["Workspace UI"] <--> Core["Koinos workspace backend"]
    Core <--> Store["Room history, tasks, decisions and artifacts"]
    Core --> Context["Context Compiler"]
    Context --> Runner["Agent runtime: master and workers"]
    Runner -->|"Progress, evidence, proposed actions"| Core
    Core -->|"Scoped change events"| Watch["Room watchers"]
    Watch -->|"Affected tasks and rooms"| Core
    Core <--> Connect["Tool connectors"]
    Connect <--> Jira["Jira or another connected system"]
```

### What a person does and what the application does

| Moment | What the person sees | What happens underneath |
| --- | --- | --- |
| Enter | Open the workspace, return to a recent room or personal session, or create one. See the conversation and active work. | Resolve identity, membership and linked sessions. Load a permitted current view and enough history to explain it. In Codegeist, the Jira project page is the entry point. |
| Talk | Asha asks the Checkout room agent a question. Its reply appears under her message. | Store the message with its author and audience. For a straightforward question the master can answer in the same session. Ordinary conversation can continue without creating a task. |
| Start work | “Verify build 42 and draft a note for QA” produces a visible task with an owner and expected result. | Record the request and link it to the originating message. The master takes responsibility or delegates named pieces. The Context Compiler selects the task brief, relevant decisions, current versions and allowed evidence for each execution. |
| Execute and collaborate | People see who is working, the latest saved result, and who owes the next action. They can reply, edit or take over a session. | The runtime runs one worker per atomic task. It returns progress and versioned outputs to Koinos. A watcher can flag affected work when a dependency changes. A replacement can resume from durable evidence once the prior execution is confirmed stopped. |
| Review and act | The room sees the result and its evidence. A routine QA finding can be accepted automatically. A proposed Jira post shows a preview and publisher. | Store review against the artifact revision. For a connected write, check the actor, current target and any hold. Call the connector and record its receipt or unresolved status. |
| Finish and return | The task shows its outcome. A participant returning tomorrow can see the draft, the decision and any open follow-up. | Completing a task closes its outstanding commitment. The room and authorized history persist. Sessions may become idle or be resumed, and the external issue follows its own workflow. Archival, retention and deletion policies still need design. |

### Records with different lifetimes

- **Workspace, project and room.** The workspace establishes the organizational boundary. Projects group related effort, and rooms define where people and agents meet. Personal sessions provide a direct entry point. How team rooms span projects is open.
- **Conversation and session.** A conversation records who said what to which audience. A session carries ongoing work with an agent, including its owner, controller and working references. The relationship between a room’s default conversation and its sessions is an open UX and data-model choice. An individual model run can end while the session continues.
- **Task and worker attempt.** A task records the outcome somebody owes. Attempts record which worker ran, which inputs it used and what it saved. A recovery starts another attempt on the same task. A master agent owns supervision for the room or session, and a watcher observes relevant changes.
- **Artifact, decision and delivery.** A draft can have many revisions. A decision can approve a specific revision for an audience. A delivery records what reached a connected system. Keeping those records distinct lets a returning user see the difference between finished work, approved work and delivered work.

### Demo deployment and evidence

For the demo, the candidate deployment is a Forge project page, one Koinos backend reached through Forge Remote, a durable store, and a supervised OpenCode worker. Forge documents a 25-second timeout for UI-to-Remote calls. The proposed UI saves a request promptly and follows progress in the room while workers run separately. OpenCode can retain execution history. Koinos owns shared task state, artifact revisions and human roles, and Jira owns its issue fields and comments. [Forge Remote contract](https://developer.atlassian.com/platform/forge/remote/essentials/) · [Pinned OpenCode source review](CODEGEIST-HANDOFF-FEASIBILITY.md)

For shared-state changes, evaluate saving the change and its event together, then delivering it to room views and watchers. AWS describes this transactional outbox pattern and the need for consumers to handle duplicate delivery. Temporal documents durable workflow execution across failures. Both inform the recovery design. The database, queue, workflow engine and Markdown storage boundary remain candidates for comparison. [AWS transactional outbox](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html) · [Temporal workflow execution](https://docs.temporal.io/workflow-execution)

### Discussion order

1. **Product map and user flow.** Walk through first entry, room creation, private sessions, inviting people and agents, starting work, and returning to it. Start with the home screen and what persists when the last person leaves.
2. **Domain model and lifecycle.** Map rooms, conversations, sessions, tasks, agents, artifacts and decisions. Establish who creates each, what can change it, and how it ends. Use both a community event and a software team to check the model.
3. **Runtime and data flow.** Trace one request and one independent change event across the UI, backend, store, Context Compiler, agents, watchers and connectors. Compare storage and deployment choices using those traces.
4. **Validation and MVP cut.** Map the smallest usable product to Forge/Jira and OpenCode. Test recovery, permission-aware context, latency and installation before committing to the physical architecture.

## Persistent world and Context Compiler

Compare a global shared memory, independent agent stores, hierarchical room memory, and shared scoped objects. The leading option combines independently addressable, versioned units with room or project organization. Physical and logical boundaries are separate choices. One database could host multiple logical scopes, with large artifacts and external data kept at their source. Evaluate raw history, extracted units and a hybrid. Candidate boundaries include messages, semantic chunks, entities, document sections, decisions, requirements, constraints and task results.

Retain source material according to retention policy. Derived units could carry identity, type, scope, owner, version, approval status, source references, dependencies and supersession links. An event history and current-state projection could distinguish a proposal from an approved decision and find the currently valid version. Organization, project, room, person, agent, session, task, artifact and runtime data have different lifetimes and ownership. An approved project decision derived from a private room needs its own disclosure decision and provenance.

| Logical level | Candidate contents |
| --- | --- |
| L0 | Active model input and ephemeral runtime state |
| L1 | Recent session turns, current task, pinned constraints, and the working set |
| L2 | Scoped and versioned room, project, personal and agent knowledge |
| L3 | Authorized originals, historical events, artifacts and external source references |

At an execution step, resolve identity and scope, collect required policy and current task constraints, retrieve and rank approved decisions, messages, dependencies and artifacts under a token budget, and record the sources and versions used. Compare pinned context, automatic retrieval, agent-driven lookup and refresh between steps. Keep provenance through summarization and compaction. Recheck context when policy, task or dependency versions change. A context snapshot can aid audit or restart, subject to freshness and revocation. Harness compaction helps an execution fit its window while Koinos owns persistent organizational state.

## Permission and disclosure

Evaluate human visibility, agent retrieval, disclosure, and action authority independently. Ask, read, publish, approve, grant, execute, delegate and control can be separate capabilities. An ask-only request goes through a scoped receiving agent and an answer disclosure policy. The result can be an approved fact or artifact, permitted summary, access request, or refusal. It should reveal only what the requester is entitled to learn, including through denial messages and metadata.

Consider relationship-based rules, scoped grants, inheritance, source labels, and policy versions. Check scope across raw sources, derived facts, indexes, embeddings, caches, traces, tool output, subscriptions, cross-room notifications, and writes into Jira or Confluence. A Director or watcher has only its granted visibility. On revocation, invalidate compiled views and consider stopping in-flight execution, blocking unauthorized output, and rebuilding the working context. Execution authority must account for the initiating human, current controller, agent identity, credential scope, action target and required approvals.

## Rooms, conversations, and sessions

Rooms hold collaborators and durable shared state. Conversations define a discussion and its audience. Tasks track work and dependencies. An execution session has its own ID, creator, owner, controller, participants, linked agent, optional room and task references, artifacts, context references and execution state. It can originate in a personal interaction or a shared room. Relationship and membership semantics are still open.

| Operation | Intended semantics |
| --- | --- |
| Share or observe | Let someone inspect authorized history, activity and outputs |
| Ask or collaborate | Answer a query or accept suggestions under separate permissions |
| Join | Add an authorized participant |
| Take the wheel | Grant temporary control over permitted instructions or actions |
| Transfer | Change ownership while retaining the same session and its work history |
| Fork | Create an independent continuation with its own state and permissions |

A lease is authorized by the owner, an existing grant or policy, with an agreed pause or checkpoint, one controller at a time for consequential actions, auditable instructions, and revocation or expiry. Collaborators can continue discussing the task. The receiving controller acts with explicitly granted capabilities and their own attributable identity.

On ownership transfer, carry the authorized transcript, context and decision references, tool results, artifacts, work-in-progress and resumable execution state so a new owner can continue. Re-authorize room membership, private or third-party data and external resources. Personal identity, credentials and unrelated memory are outside the transfer grant. For material the recipient cannot receive, obtain authority, explain a partial handover explicitly or block full transfer. Resolution of open tool approvals, terminal processes and uncommitted files is part of the checkpoint research.

## Watchers, routing and obstruction

A room Watcher observes signals, maintains context, propagates relevant changes in either direction, and detects conflicts that may warrant intervention. Proposed event-driven processing can use deterministic rules for routine triggers and small model calls for semantic judgments. Compare push, pull and a hybrid of scoped versioned change notifications with authorized retrieval. Evaluate subscriptions, dependency discovery, batching, deduplication and feedback-loop bounds. Keep private content within its scope and seek approval for any broader disclosure.

A watcher may **inform**, **warn**, **pause** a specific action for review, or request a **block** under enforced policy. A proposed schema change that invalidates an approved API dependency can identify the affected task and ask owners to resolve it before execution. A policy controller determines action enforcement. Policy-permitted overrides are scoped and attributed, with a reason, affected work and an audit entry. Authorization denials remain binding.

## Tasks and execution

Task orchestration records who initiated work, the accountable owner, assigned team or member, participating agents, dependencies, monitor, scopes and approval requirements. Validate assignments using role, skills, responsibility, membership, authorization and availability. Allow cross-team exceptions through policy and apply checks recursively to agent delegation. A delegated task carries only the context and authority required for that assignment.

The candidate unified task view keeps native, private-room and agent subtasks authoritative in Koinos. Jira owns its issue fields, workflow, assignment and supported relationships, while Koinos owns linked agent and session progress. For Jira, show a confirmed write promptly and reconcile external changes through events, refresh and polling as needed. Persist delivery state and make retries safe. Track pending or failed Jira writes visibly. Native fallback work uses its own authority.

Use one full harness behind a capability-aware adapter for start, message, observe, tool approval, interrupt, checkpoint and resume. OpenCode source could supply the agent/provider loop, sessions, compaction, tool and approval system, subprocess and worktree features, subagents, MCP and events. Evaluate reuse at the source boundaries and preserve notices for reused code. Lightweight Daemons can use event-triggered functions or bounded model calls. TypeScript, React, PostgreSQL or Forge SQL, and isolated remote workers are candidates. [Decision log](DECISIONS.md) · [Research roadmap](RESEARCH-ROADMAP.md)
