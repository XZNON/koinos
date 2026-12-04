# Research roadmap

Start with organizational context, then work through the contracts that govern visibility, compilation and distribution. Areas A–D can overlap. The harness, workspace, orchestration and integrations can be evaluated against those contracts. These are research areas. Phase I consolidates the evidence and fixes the MVP scope.

| Area | Priority | Questions and expected output |
| --- | --- | --- |
| **A — Context fundamentals and architecture** | Critical | Define what counts as context and as authoritative world state. Compare global, agent-local, hierarchical and shared scoped storage. Test raw, extracted and hybrid memory at message, semantic, entity, document, decision and task granularity. Address temporal validity, retention, provenance, persistence and recovery. Produce a proposed data contract and comparison baseline. |
| **B — Permissions and information flow** | Critical | Specify human and agent visibility, ask-only and direct read, disclosure, data ownership, delegation and execution identity, revocation and session-transfer security. Trace private material through derived facts, indexes, caches, traces, tool outputs and connected writes. Produce a permission matrix and adversarial scenarios. |
| **C — Context Compiler and retrieval** | Critical | Compare static, automatic, on-demand and dynamic assembly. Specify pinned constraints, retrieval and ranking, token budgeting, compaction, policy-aware caching, freshness and failure behavior. Compare keyword, semantic, temporal, graph and hybrid retrieval. Produce input/output contracts, context traces and performance comparisons. |
| **D — Context distribution and Daemons** | Critical | Compare push, pull and hybrid routing. Model bidirectional subscriptions, dependencies, event relevance, deduplication, batching and feedback loops. Specify watcher activation, pause and block boundaries, override authority, and cost controls. Produce a proposed event contract and a conflict example. |
| **E — OpenCode source architecture** | High | Inspect reusable modules, transitive dependencies, prompt construction, session storage and compaction, authorization hooks, interruption, worker isolation, checkpoint and resume. Compare limited source reuse, a fork and SDK/plugin boundaries. Check notices and compare Pi as the fallback on runtime overhead and integration effort. Produce a harness decision with evidence. |
| **F — Organization, rooms and sessions** | High | Define houses, projects, rooms, private spaces, conversations and participant relationships. Specify sharing, joining, leases, ownership transfer and forks, including history, working artifacts, context grants and concurrent control. Produce a checkpoint transfer proof and lifecycle proposal. |
| **G — Task and agent orchestration** | High | Test monitored delegation, human intervention, assignment policy, dependency tracking and authority limits. Compare field ownership, authenticated writes, duplicate handling, outage behavior and reconciliation for native and Jira tasks. Produce an assignment and task-sync contract. |
| **H — Atlassian and external integrations** | High | Verify Forge and Remote installation, access and data handling. Validate Jira and Confluence workflows and assess Teamwork Graph, Rovo, MCP, A2A, Bitbucket and portable provider contracts. Produce an integration shortlist and submission eligibility check. |
| **I — MVP architecture and validation** | Required | Consolidate contracts and feasibility evidence, set acceptance thresholds, run benchmark and permission tests, and choose one installable judge walkthrough. Produce the final MVP plan and scope. |

## Benchmark plan

Use a synthetic organization with authorized and restricted rooms, task and agent dependencies, sequential decision revisions, and delayed or duplicated events. Compare full history, summary-only, isolated agent memory and the scoped compiler where applicable. Use the same cases and budgets for each candidate, and record which source and version drove each result.

| Test cases | Expected behavior |
| --- | --- |
| Long history and multi-session work | Recover an old requirement and resume after process restart |
| Changed decision and conflicting proposals | Prefer the current approved version and identify its source |
| Authorized cross-room query, ask-only and direct denial | Use permitted answers and avoid disclosure through text, sources or metadata |
| Permission revocation and concurrent control | Reject subsequent access and actions, and handle in-flight work explicitly |
| Session transfer to an absent participant | Preserve authorized history and work state, reconcile grants, and resume |
| Concurrent updates, duplicate events and delayed Jira changes | Avoid silent overwrites, repeat effects or false confirmation of external state |
| Watcher obstruction and irrelevant changes | Hold a real conflict, explain the effect and ignore unrelated activity |
| Missing, stale or uncertain evidence | Prefer current evidence or abstain and surface the gap |

Measure retrieval accuracy, stale-information rate, permission violations, compiler and event-to-refresh latency, token and model-call cost, storage growth, watcher false positives and missed conflicts, unnecessary activations, and recovery reliability. Permission failures gate the MVP. Establish performance targets from experiments. LongMemEval was identified in the conversation as a reference for recall, temporal reasoning, updates and abstention. Koinos also needs its organizational cases.

Previously discussed reading candidates include MemGPT and Letta for memory hierarchies, Graphiti and MemOS for temporal or transferable memory, OpenCode for harness internals, Zanzibar and SpiceDB for authorization consistency, and event sourcing for durable state. [MemGPT](https://arxiv.org/abs/2310.08560) · [Letta](https://docs.letta.com/) · [Graphiti](https://github.com/getzep/graphiti) · [MemOS](https://arxiv.org/abs/2505.22101) · [Zanzibar](https://research.google/pubs/zanzibar-googles-consistent-global-authorization-system/) · [SpiceDB](https://authzed.com/docs/spicedb/concepts/consistency) · [Context engineering](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents) · [Event sourcing](https://learn.microsoft.com/en-us/azure/architecture/patterns/event-sourcing)
