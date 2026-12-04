# Phase A — Context fundamentals and architecture

**Status:** Initial research pass, 26 November 2026. The proposed contract and comparison cases below are ready for review. The worked example was traced by hand. No prototype or performance measurements informed the recommendation.

## Starting question

When an agent resumes a checkout task after other teams have changed the project, what durable state tells it **what is in force, who established it, when it applies, and which evidence it can use**? Koinos needs the same answer for a new model run, a watcher reacting to a change, and a permitted session recipient. Each consumer can have a different view of the evidence. [Product vision](PRODUCT-VISION.md) · [Architecture proposals](ARCHITECTURE-PROPOSALS.md)

## What to persist

| Layer | Proposed responsibility |
| --- | --- |
| Source evidence | Retain scoped messages, observations, approval events, and exact artifact references according to retention policy. Keep the source's identity and version. For external material, prefer a versioned reference and track when it was verified. |
| Authoritative state | Version the decisions, constraints, contracts, task state and dependencies people or workflows rely on. Each kind has an explicit approving authority or owning system. Koinos can own its decisions and native tasks while Jira owns Jira issue fields under the existing proposal. |
| Derived views and indexes | Keep excerpts, summaries, extracted facts, search indexes and views traceable to their source versions. Rebuild or invalidate them when sources, authority or policy change. Extracted facts can surface a candidate for approval. |
| Compiled execution context | Assemble a bounded view per agent, task and execution step. Record the selected versions for audit and resumption where policy permits. Recompile under current authority after a restart or transfer. |

This preserves the original split between a durable workspace and a disposable model window. MemGPT provides a precedent for managing information outside that window. LongMemEval evaluates indexing, retrieval and reading separately, and reports benefits from splitting lengthy sessions into smaller units in its own experiments. Neither study measures Koinos's organizational approval or disclosure rules. [MemGPT](https://arxiv.org/abs/2310.08560) · [LongMemEval](https://arxiv.org/html/2410.10813v2)

## Compare logical layouts before choosing infrastructure

| Layout | Useful baseline | Trade-off for Koinos |
| --- | --- | --- |
| Global workspace history | A single chronological collection with per-record authorization | Simple to retain and search. A retrieved message still needs interpretation to establish whether it is in force. |
| Agent-local memory | Separate per-agent records and summaries | Useful for preferences and personal work. Copies of shared decisions can diverge as versions change. |
| Room hierarchy | Room logs and inherited context for subrooms | Useful for navigation and local scope. A dependency across sibling teams still needs an explicit link and authorization. |
| Shared scoped records | Versioned objects per owner and scope, referenced by rooms, tasks and agents | The leading candidate for shared authoritative state. It requires explicit owner, version, disclosure and invalidation semantics. |

A single transactional store could hold independently scoped records and typed relationships. PostgreSQL is a plausible baseline for the comparison. Its row policies can constrain database access under the right roles. Application-level checks still need to govern what agents can disclose, how sources are cited and which side effects they can perform. A graph store or vector index would need a measured benefit against the relational baseline. [PostgreSQL row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)

## Proposed context record contract

| Group | Minimum information to test |
| --- | --- |
| Identity | Stable object ID, version, kind, and subject or authority key, such as Checkout's API contract |
| Scope and authority | Owning system or team, scope reference, policy reference, state such as proposed, approved, superseded or withdrawn, and the actor or workflow that established the state |
| Time | Recorded time and effective time. End of validity where needed. An external observation records when it was received or verified and which source revision it represents. |
| Evidence | Versioned source or approval reference, sensitivity of that reference, and links to earlier versions or affected dependencies |
| Payload | One coherent decision, constraint or artifact reference. Preserve enough qualifiers to apply it correctly. |

Use semantic units for changeable, independently actionable state such as a decision or contract. Keep original turns and artifact sections usable for detailed recall. Document, entity and task-level views can group references without becoming duplicate authorities. Any exact chunking threshold belongs to the benchmark.

Select current state from versions approved by the designated authority and effective for the requested time. A newer message, earlier proposal, or delayed observation does not supersede an approved record. Where the source gives no reliable ordering or two authorities appear to conflict, surface the ambiguity and require resolution before a consequential action. Graphiti is a precedent for tracking when facts become and cease to be valid. The authority and approval rules here are Koinos proposals. [Zep / Graphiti temporal design](https://arxiv.org/html/2501.13956v1)

For Koinos-owned decisions, start the comparison with a guarded revision write and a current-state lookup updated in the same transaction. Record the actor, expected prior version and change identity so concurrent approvals and retries can be detected. Treat an index or asynchronous projection as potentially behind. Keep restricted payloads in scoped records and consider event references only where the recipient may learn the referenced record exists. Retention and deletion must cover the source, copies, derived entries and indexes. An independently approved publication needs its own explicit retention and authority rules. Full event replay is an alternative if restoration needs justify it. Replay carries ordering, schema evolution, projection lag and deletion costs. [Microsoft event sourcing guidance](https://learn.microsoft.com/en-us/azure/architecture/patterns/event-sourcing)

## First comparison fixture

Use one Checkout project with Frontend, Backend and a restricted Backend discussion. The frontend agent can ask Backend for a permitted answer. Its ask grant does not permit direct access to the underlying discussion or contract record in this fixture.

| Sequence | Input | Expected result for the frontend agent |
| --- | --- | --- |
| 1 | Backend publicly approves contract v1 for immediate use. | An authorized ask can return v1, cited to a shareable approval. |
| 2 | The restricted discussion proposes a breaking field name. | The approved answer stays v1. A direct request gets no restricted text, citation or identifying metadata. |
| 3 | Backend approves v2 and publishes it with a later effective time and a shareable approval. | Before the effective time, current work uses v1. At or after that time, current work uses v2. Historical queries can distinguish what applied at each point. |
| 4 | An external observation referring to v1 arrives after v2 is effective. | Current state remains v2. The observation is evidence about v1. |
| 5 | The agent restarts after the ask grant is revoked. | The task and its authorized work state can resume. The prior ask grant and cached response cannot authorize a new disclosure or tool action. |

For a fair comparison, give each variant the same evidence, authority metadata, prompt budget and enforcement rules. Compare scoped raw retrieval, scoped summary-only retrieval, and the hybrid of versioned state with source retrieval. Add an old but still-valid requirement to test whether compaction or small chunks drop qualifiers. Run latest-state, historical-state, source-provenance, and denied cases. Record correct version selection, recovered qualifiers, denied-data exposure, retrieval cost, context size, and restart behavior. All variants must satisfy the same disclosure expectations. The table states expected outcomes. Results and thresholds are pending.

The immediate Phase A work is to exercise these variants against the fixture and decide which fields and persistence guarantees earn their complexity. The same fixture gives Phase B a concrete starting point for ask-only, citation filtering, and revocation. [Research roadmap](RESEARCH-ROADMAP.md) · [Open questions](OPEN-QUESTIONS.md)
