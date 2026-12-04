# Phase A — Graph memory for Koinos

**Question.** Which relationships should Koinos represent explicitly, and which queries improve when the Context Compiler follows them? Graph memory stores items as nodes and typed relationships as links. Which links are authoritative, how to retrieve them, and where to store them are separate design decisions. [Feature review](CONTEXT-PAPER-FEATURE-REVIEW.md)

## What graph memory could represent

| Graph | Example query | Role in Koinos |
| --- | --- | --- |
| Organizational dependencies | Which tasks and teams depend on Checkout API? | Route watcher notifications, show impact and find likely conflicts. Prefer verified task, contract and ownership links. |
| Decision versions | Which revision supersedes v1, and which was effective at this time? | Track approval lineage and validity. Resolve current state from the designated authority and effective interval. |
| Evidence and provenance | Which approved publication supports this answer, and which action used it? | Explain answers and actions, revalidate dependent records, and provide a scoped audit view. |
| Inferred memory associations | Which past conversations or related terms help explain this decision? | Retrieve additional evidence via names, entities, topics, time or nearby messages. Mark inferred links as suggestions and preserve source references. |

One Checkout example shows why links can help independently of text similarity. A task called **Guest form** may never mention the schema by name. A recorded dependency still connects it to the contract. The Frontend agent can receive an authorized answer citing an approved publication. A restricted source or derivation path can stay visible only in an authorized audit view.

```mermaid
flowchart LR
    Task["Guest form task"] -->|depends on| Contract["Checkout API contract"]
    Contract -->|version| V2["Approved v2"]
    V2 -->|supersedes| V1["v1"]
    V2 -->|supported by| Publication["Approved publication"]
    Publication -->|may cite| Answer["Permitted frontend answer"]
```

## What the literature supports

| Source | Mechanism and evidence | Koinos implication |
| --- | --- | --- |
| [COLLABMEM and TMS-GRAPH++, EMNLP 2026](https://aclanthology.org/2026.emnlp-main.1194/) | A scope-aware memory graph with role-filtered views, writer and provenance information, and current-value marking. The matched harness evaluates six collaborative-memory competencies. The graph has the highest reported average among non-oracle systems tested. | Closest precedent for scoped graph memory in Koinos. Use its tests for sharing, role routing, provenance and retention. Its system mixes graph structure with policies and role views, so its overall lead does not isolate a graph database effect. |
| [Zep / Graphiti paper](https://arxiv.org/html/2501.13956v1) · [Graphiti namespacing](https://help.getzep.com/graphiti/core-concepts/graph-namespacing) | Transforms source episodes into graph entities and facts, tracks validity and recording history, and can invalidate old edges while retaining history. Graphiti namespaces support grouping and its docs require the application to authorize namespace selection. | Strong candidate to study for changing facts and hybrid retrieval. Evaluate entity conflation and inferred supersession. Room membership, ask-only and authority to approve a decision belong in Koinos policy. |
| [Hindsight, ACL 2026 demo](https://aclanthology.org/2026.acl-demo.27/) · [Hindsight documentation](https://hindsight.vectorize.io/best-practices) | Uses keyword, semantic, graph and temporal recall over PostgreSQL with pgvector, with scoped memory banks and fact/belief separation. | Evidence that relational storage can support graph retrieval. Compare the graph recall contribution against keyword and temporal paths on the same evidence. Treat bank isolation and cross-room disclosure as distinct concerns. |
| [T-Mem, October 2026 preprint](https://arxiv.org/html/2610.12874v1) · [TSHMem, EMNLP 2026](https://aclanthology.org/2026.emnlp-main.1034/) | T-Mem reconstructs sequences and support among multi-party messages. Its controlled comparison takes the same BM25-retrieved evidence and changes how it is organized. TSHMem uses temporal relevance in traversal over utterances, statements, summaries and entities. | Test linked or chronological evidence formatting separately from graph retrieval. A useful temporal view may be formed over authorized candidates for an individual request. |
| [APEX-MEM, ACL 2026](https://aclanthology.org/2026.acl-long.749/) · [AMA-Bench, ICML 2026](https://proceedings.mlr.press/v306/zhao26bs.html) | APEX-MEM uses append-only temporal events and query-time reasoning over a property graph. AMA-Agent combines a causality graph with tool retrieval, evaluated on agent-environment trajectories. | Test historical evidence and links between actions, tool results and dependencies. These evaluations answer a different question from whether an actor is authorized to commit a change. |
| [TAGGRAPH, October 2026 revision](https://arxiv.org/abs/2609.38353) · [GroupMemBench](https://arxiv.org/abs/2605.14498) · [BRIDGE, November 2026](https://arxiv.org/abs/2611.22179) | TAGGRAPH reports different winners across datasets, with BM25 ahead of its strongest graph variant on LongMemEval-S retrieval MRR. GroupMemBench observes competitive BM25 on group conversations. BRIDGE reports that simple hybrid retrieval can compete on recall benchmarks while rule application and pattern induction favor different memory representations. | Keep a strong lexical or hybrid baseline. Score exact IDs, ambiguous terms, exception clauses and downstream action. Check whether extraction has discarded details or merged different entities. |
| [Microsoft GraphRAG](https://arxiv.org/abs/2404.16130) · [RAG vs. GraphRAG, November 2026 revision](https://arxiv.org/abs/2502.11371) | The original GraphRAG uses entity communities and generated reports for whole-corpus questions. The comparative study reports strengths and trade-offs by task. | Consider community-based summaries for broad discovery where scope permits. Resolve the current approved contract with a direct authority lookup and use graph retrieval for related evidence and impact. |

## Storage and authorization choices to test

- **Relational records and typed links.** A candidate MVP can represent task, contract, decision, approval and evidence IDs in versioned records with indexed relationships. A small bounded join can answer a known dependency question. Keyword or hybrid search handles discovery. Verify a direct current-version lookup and a typed impact traversal independently.
- **Dedicated graph store or extracted graph index.** Consider it when variable-depth traversals, multiple relationship types, or entity discovery earn the added write, repair and indexing work. If it is a derived index, test its lag and ability to rebuild without reintroducing revoked or deleted material. Compare storage engines only after establishing the value of the same logical graph.
- **Permission-aware traversal.** Authorize starting nodes, links, intermediate nodes, returned records and citations. A hidden path can reveal relationships through degree counts, ranking, notifications or error messages. Keep any independently approved publication in an explicit audience. Strictly scoped indexes or authorized projections may be necessary for discovery workloads.
- **Authority before inference.** A link inferred from a conversation can suggest a dependency and trigger review. A verified dependency can drive required routing under policy. A published approval governs the decision revision. Similarity, link popularity and model-generated confidence are evidence for ranking and review.
- **Time on records and links.** Distinguish when a fact applied from when the system learned it. Changes to membership, task dependencies and source permissions may also invalidate a path. Verify the relation and revision again where a consequential action depends on them.

## Controlled graph comparison for Checkout

1. **Text baseline.** Retrieve authorized turns and document sections using BM25 or hybrid text search, with a chronological view and version metadata available.
2. **Versioned records plus text.** Add direct lookup of authoritative decision, effective time and applicable policy. Retrieve supplementary evidence through the same text search, with the same source material and context budget.
3. **Typed graph traversal.** Keep the records and controls from variant 2, and add bounded traversal over dependency, supersession and provenance links. Use verified links first. Test inferred links in a distinct run so extraction and traversal effects are distinguishable.
4. **Evidence presentation ablation.** For one comparison, give both outputs the same evidence. Render one as a chronological list and one as a chain with relation, time, status and provenance. This isolates the presentation effect used in T-Mem's controlled experiment.

Run exact current-version lookup, as-of history, why-v2 provenance, indirect impact from a task with unrelated wording, and a hidden intermediate link. Add an irrelevant entity with the same name, revoked evidence, and a reactivated older requirement. Score effective-version accuracy, authorized path and citation quality, impacted-task recall and precision, leaks or false denials, stale-action rate, latency, tokens and write overhead. Graph traversal should earn its place on relationship queries while meeting the same authority checks as the simpler baseline.

**Working proposal.** Compare versioned state and a small typed dependency and provenance graph backed by relational records, with text search for discovery. A memory framework or separate graph database is an open choice pending the comparison. The cited results are author-reported and use different tasks and settings. No graph implementation or Koinos benchmark result exists from this review. [Existing Checkout fixture](PHASE-A-CONTEXT-FUNDAMENTALS.md)
