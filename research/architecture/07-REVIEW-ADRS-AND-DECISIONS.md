# Critical review, ADR register, traceability and decisions

December 3, 2026 · Second architecture pass · Proposed for joint review

This chapter closes the second pass. It records what was challenged and what changed, consolidates every architecture decision record into one register, traces each approved decision and MVP step to a design and a validation, lists risks and assumptions, proposes the Codegeist cut, and ends with the decisions that need your approval. Nothing here is approved. Approved decisions D01–D19 are inputs; where this pass recommends changing an earlier *proposal* or a chapter 01–04 candidate, the change is listed with its evidence in §2.

Inputs: chapters [01](01-ARCHITECTURE.md)–[04](04-REVIEW-AND-VALIDATION.md), [05 · Use cases and lifecycle](05-USE-CASES-AND-LIFECYCLE.md), [06 · Intelligence and decision models](06-INTELLIGENCE-AND-DECISION-MODELS.md), and four research reports produced for this pass (R1 decision-model products, R2 open models and hosted economics, R3 routing, calibration and reliability, R4 independent adversarial review), which are summarized in chapter 06 §3 and in §2 below. R4 was written by a reviewer who received only the product documents and chapters 01–04, not this pass's conclusions.

## 1. Method

| Step | What was done | Output |
| --- | --- | --- |
| Discovery | Read all 25 research files and the original concept. Separated approved decisions (D01–D19), proposals (P01–P09) and chapter 01–04 candidates. | [05](05-USE-CASES-AND-LIFECYCLE.md) §1 |
| Requirements | Built a 65-item use-case inventory with MVP, Seam and Later tiers, and a 27-item inventory of operations that might need intelligence. | [05](05-USE-CASES-AND-LIFECYCLE.md) §2, [06](06-INTELLIGENCE-AND-DECISION-MODELS.md) §2 |
| Research | Three parallel literature and vendor surveys (about 470 sources, each labelled vendor-claim, independent or primary), plus an independent adversarial review. | [06](06-INTELLIGENCE-AND-DECISION-MODELS.md) §3 |
| Experiments | Two independent annotators wrote 719 labelled Koinos cases across six judgment tasks without seeing the methods. Rules, classical ML, three embedding models, two cross-encoders, two NLI models and two small LLMs were run on CPU; then, by your direction, a hosted decision model (SubQ Snap 1.2) and a hosted general LLM (SubQ Savant 1.4) were run on the same cases. | [06](06-INTELLIGENCE-AND-DECISION-MODELS.md) §5–§7 |
| Design | Added the subsystems the first package left implicit and corrected contradictions. | [05](05-USE-CASES-AND-LIFECYCLE.md) §4 |
| Critical review | Compared this pass's first drafts with R4 and with the experiment results; recorded every reversal. | §2 below |
| Traceability | Mapped D01–D19 and the five MVP steps to design locations and validation gates, re-grading chapter 04's coverage claims. | §5 |

## 2. What was challenged and what changed

### 2.1 Initial hypotheses of this pass that did not survive

| # | Initial hypothesis (this pass) | Evidence against | Revised position |
| --- | --- | --- | --- |
| H1 | Koinos needs a model-based participation router to decide which agent speaks. | Humans agree poorly on when an unaddressed assistant should speak; LLMs show a documented speak bias and are at chance on next-speaker prediction (R3 §5.1). In the T1 experiment the best learned hybrid gained about 8 accuracy points over always staying quiet, with lower precision than explicit-addressing rules (0.81 against 0.85), and the small local LLM said "activate" to every item. A hosted decision model (SubQ Snap) did answer the question well: 25 of 26 implicit activations caught, 3 of 91 wrong activations, but about half its alerts would be wrong at a 5% base rate without a high threshold ([06](06-INTELLIGENCE-AND-DECISION-MODELS.md) §6.1–§6.2). Group-chat frameworks all lack a "nobody speaks" outcome (R3 §5.2). | Deterministic router for the MVP; unaddressed messages activate nobody; agents never trigger each other through chat ([05](05-USE-CASES-AND-LIFECYCLE.md) §4.1). Model-based activation becomes credible as an opt-in agent-forward room mode after the MVP. |
| H2 | Local encoders and small models are needed to keep judgment cost down. | Measured: SubQ Snap costs about $0.01 per 1,000 Koinos decisions and answers in 0.3 s; local methods were 15–40 points less accurate and small local LLMs took seconds per call ([06](06-INTELLIGENCE-AND-DECISION-MODELS.md) §6, §8). | Rejected. By your direction (December 3, 2026) Koinos does not run models locally; judgments use hosted decision APIs. |
| H3 | Model-assisted conflict detection should gate actions (P03 wording). | GPT-4 recall on document-level contradiction was 8% (ContraDoc); optimized injections steer judges 89–99% of the time; adaptive attacks defeat published probabilistic defenses (R3 §4–§5). Measured: local methods reached 0.54 on T4; SubQ Snap reached 0.94 with conflict precision 0.95 and recall 0.98, yet would still raise about one false alarm per real conflict at a 5% base rate unless thresholded, made confident errors, and followed planted instructions until hardened framing was added ([06](06-INTELLIGENCE-AND-DECISION-MODELS.md) §6.2, §6.4). | Blocking is deterministic only: stale-revision references and authority. Semantic conflict detection is an advisory warning, now accurate enough to build (Q-08); it may add a human review, never remove one. |
| H4 | Reusing harness session history is a cheap continuity path (chapter 03, FEAS). | Superseded decisions in harness history compete with the current head (R4 F5). | Fresh harness session per run; the compiler is the only context authority ([05](05-USE-CASES-AND-LIFECYCLE.md) §4.7). |
| H5 | Agent-to-agent limits of depth 4 and 6 exchanges are enough. | Conversational agent-to-agent traffic is itself the failure class (R4 F7, original §68). | No chat-triggered agent turns; delegation depth ≤ 2; ≤ 3 asks per task ([05](05-USE-CASES-AND-LIFECYCLE.md) §4.1). |
| H6 | The new typed decision-model APIs (Jev, SubQ Snap) are a natural fit for every Koinos judgment. | Early access or public preview; hosted only, US-hosted; no published calibration from either vendor; independent tests show Jev at 61% on relevance gating and at chance on routing; option order changed 1.8% of answers; state text is an injection surface (R1 §1–§2). | Partly overturned by measurement. On Koinos questions SubQ Snap 1.2 reached 0.85–0.95 accuracy, was calibrated, stable under reordering and repetition, and beat a general LLM on the same questions ([06](06-INTELLIGENCE-AND-DECISION-MODELS.md) §6). Not a fit for *every* judgment: not for gates, not without hardened framing, and only with a fallback provider and accepted data terms. |
| H7 | Chapter 04's gates G1–G6 validate the design. | They cover the transactional envelope but not the agent turn, budgets, provider outage, LLM-mediated leakage, demo identity or latency (R4 F10). | New gates G7–G10 (§7); G1–G6 scaled down for the MVP. |

### 2.2 Findings of the independent review and their disposition

R4's verdict: chapters 01–04 carefully design the envelope around agent work and barely design the agent itself. This pass agrees. Each finding below is either adopted into chapter 05, proposed as a revision to chapters 01–04, sent to you as a decision, or rejected with a reason.

| R4 | Severity | Finding (short) | Disposition | Where |
| --- | --- | --- | --- | --- |
| F1 | Critical | No agent-turn contract, tool surface or agent-command idempotency | **Adopted.** Turn contract, single Koinos MCP bridge, `(run_id, tool_call_seq)` keys. Feasibility is gate G7. | 05 §4.7 |
| F2 | Critical | Agent disclosure from private context undesigned; tension with D02/D17 | **Adopted.** Invariant I-1 and release modes R1–R3. | 05 §4.8 |
| F3 | Critical | Scope does not fit 19 days; no cut line or kill criteria | **Adopted as proposal.** Cut and gates in §8; approval Q-01. | §8 |
| F4 | High | Session and control semantics undefined in shared rooms | **Adopted.** Role-owned room session, read-only turns, safe checkpoint, `transfer_pending`. | 05 §4.9 |
| F5 | High | Harness history as a second context authority | **Adopted.** Fresh session per run. | 05 §4.7 |
| F6 | High | Model credentials, budgets, outages undesigned | **Adopted.** Model gateway with per-run tokens, spend ceilings, `provider_unavailable`. | 05 §4.4 |
| F7 | High | No participation routing or loop limits | **Adopted** (this pass had a looser draft; tightened). | 05 §4.1 |
| F8 | High | Decision capture, publication supersession, dependency source, override undesigned | **Adopted** except publication supersession, which is decision Q-02. | 05 §4.3, §4.8 |
| F9 | High | Judges likely have one Atlassian account | **Decision Q-09.** | §9 |
| F10 | High (process) | Chapter 04 anchored and over-claims coverage | **Adopted.** Re-graded traceability in §5; new gates in §7. | §5, §7 |
| F11 | Medium | Approval binds to a generation that leases bump | **Adopted.** Remove the field; transfer retires approvals. Revision to [02](02-DATA-CONTEXT-AND-AUTHORIZATION.md). | 05 §4.9, §3.2 |
| F12–F15 | Medium | Opaque cursors, RLS, generic outbox, policy epochs and bitemporality over-built for the MVP | **Adopted as MVP deferrals**, kept as architecturally supported. Decision Q-13 because they reverse chapter 02 recommendations. | §3.2, §8 |
| F16 | Medium | Worker overlap mis-ranked; gVisor and cross-host stop proof unnecessary for a tool-less worker | **Adopted**, with the stop-evidence question sent to you (Q-03) because D18 requires confirmed stop. | 05 §4.4 |
| F17 | Medium | Restore generations, blob pipeline, telemetry segregation, Yjs | **Adopted as deferrals.** | §8 |
| F18 | Medium | No notification design; D19 has no channel when the publisher is away | **Adopted.** In-app inbox and pinned D19 notice; app-token read treated as evidence only; no out-of-app alert in the MVP, stated honestly. | 05 §4.5 |
| F19 | Medium | "Verify" has no execution tool; suitability, agent definitions, memory undesigned | **Adopted.** "Verify" reads seeded build evidence in the MVP; deterministic suitability; seeded definitions; personal memory deferred. | 05 §4.6 |
| F20 | Medium | Load-bearing unverified assumptions (Forge Remote round trip, bridge latency, OpenCode config, comment-property read-back, hosting) | **Adopted** into risks R-01–R-07 and gates. | §6, §7 |
| F21–F24 | Low | Naming drift, wording, UI transport seam, document usability | **Adopted.** Glossary in §10; a normative build spec is proposed as the first artifact after approval (Q-14). F22 wording fix listed in §3.2. | §3.2, §10 |

**Where this pass disagrees with or qualifies R4.**

- R4's MCP bridge assumes the pinned OpenCode release can run with exactly one MCP server enabled while shell, plugins and native subagents are off. That is unverified; v1.19.6 is pinned but v2.0.23 is installed locally and the configuration surface has drifted (chapter 03). It is therefore a gate (G7) with a fallback, not a settled design.
- R4 proposes date gates beginning December 6. Implementation has not been authorized. The gates in §8 are offered as a scope proposal; every day of review before approval moves them.
- R4 treats the generic outbox as deferrable. This pass agrees for the MVP but keeps the per-scope sequence counter, because audience-partitioned feeds still need ordering and it costs one row update per write.

### 2.3 What this pass found that R4 did not

- **No separate intelligence operation is *required* in the MVP, but two are now worth having.** Every MVP flow is deterministic or happens inside the agent's own LLM turn. Local methods could not support any standalone judgment; a hosted decision model can, as an advisory signal ([06](06-INTELLIGENCE-AND-DECISION-MODELS.md) §6, §12). The proposal is two *Should* features on one small seam: conflict warnings (D04) and a decision chip.
- **The T1 annotator labelled most correct activations as implicit.** In the T1 dataset, explicit mention or reply rules reach 0.85 precision but only 0.30 recall on "activate". Either users expect more unaddressed replies than the router allows, or the annotator over-labelled. SubQ Snap caught 25 of the 26 implicit activations ([06](06-INTELLIGENCE-AND-DECISION-MODELS.md) §6.1), so the risk now has a measured remedy (opt-in agent-forward rooms); whether users want it still needs user evidence (Q-05).
- **Typed decision APIs converge on one wire shape** (`/v1/systemone`, spoken by more than ten providers). If Koinos later adds semantic judgments, a single `JudgmentOp` interface can target SubQ Snap, Jev or any other System One provider without code changes ([06](06-INTELLIGENCE-AND-DECISION-MODELS.md) §10).

### 2.4 Revision after hosted measurement (December 3, 2026)

After the first draft of this chapter you directed that Koinos run no local models and stay model-agnostic, with the harness as the main work, and provided a SubQ key. SubQ Snap 1.2 and, as a comparison arm, the general LLM SubQ Savant 1.4 were run on the same 719 cases ([06](06-INTELLIGENCE-AND-DECISION-MODELS.md) §6). What changed:

| Earlier position | Evidence | Revised position |
| --- | --- | --- |
| No standalone judgment is good enough to show users (N10, Q-11) | Local methods 0.26–0.79; Snap 0.85–0.95, calibrated, deterministic across three runs, 0.3 s, about $0.01 per 1,000 | Two advisory *Should* features on Snap: conflict warnings and the decision chip |
| D04's semantic part deferred (Q-08) | Snap conflict precision 0.95, recall 0.98 on T4 | Keep D04 whole as warnings; blocking stays deterministic |
| Implicit activation has no measured remedy (R-08) | Snap caught 25 of 26 implicit activations, 3 wrong in 91 | Opt-in agent-forward rooms are the first post-MVP judgment |
| Decision models are unproven and weak on relevance (H6) | Snap 0.89 on relevance (0.93 hardened), but 15% false positives at the default cut | Use with thresholds fitted to base rates; never as a gate |
| Local tier with break-even triggers (H2, N8) | Your direction; local methods 15–40 points worse | No local models |

What did not change: the deterministic MVP *Must* path, the security boundary, and the rule that no judgment may remove a rule-mandated review or notice. The hosted results also added risks R-13 (preview provider as data processor) and R-14 (injection; 9 of 29 planted instructions followed until hardened framing was added).

## 3. Proposed revisions to chapters 01–04

These are proposals. Chapters 01–04 were not edited in this pass.

### 3.1 Additions

| Chapter | Addition | Source |
| --- | --- | --- |
| 01 · System structure | Add the participation router, model gateway, tool bridge and notification store to the component diagram. | 05 §4 |
| 01 · Interfaces | Add the agent tool surface and the coordinator commands listed in 05 §4.7. | R4 F1 |
| 02 · Schema | Add `run`, `job`, `notice`, `agent_definition` and `release_mode` fields; add the information-flow invariant I-1 as the first compiler rule. | 05 §4.7–§4.8 |
| 03 · Execution | Fresh harness session per run; harness transcripts stored as evidence only; single MCP server enabled; per-run gateway token as the only credential. | R4 F1, F5, F6 |
| 04 · Validation | Add gates G7–G10 and the failure classes cost runaway, provider outage, agent loops, LLM-mediated leakage, demo identity and chat latency. | R4 F10 |

### 3.2 Corrections and MVP simplifications

| Chapter | Current text | Proposed change | Kind |
| --- | --- | --- | --- |
| 02 · Approval record | Includes `session_control_generation` and `payload_digest` | Remove both; transfer transaction retires approvals; immutable `revision_id` binds the payload | Contradiction fix (R4 F11) |
| 02 · Revocation wording | "requests cancellation of a send already begun" | "A revocation after claim cannot stop that send; its outcome is recorded and reconciled." | Wording fix (R4 F22) |
| 02 · Cursors | Opaque, authorization-bound, renewing cursors | MVP: one feed per audience scope with an integer sequence and a membership check on every poll. Opaque cursors remain architecturally supported. | Deferral (Q-13) |
| 02 · RLS | Tenant RLS as defense in depth | MVP: workspace-scoped repository, composite foreign keys, a cross-tenant query test. RLS before real customer data. | Deferral (Q-13) |
| 02 · Outbox | Generic outbox with consumer progress | MVP: `job` table with `SKIP LOCKED`; synchronous dependency watcher. Outbox when a second consumer exists. | Deferral (Q-13) |
| 02 · Decisions | Bitemporal `effective_from/to` | MVP: `status ∈ {proposed, approved, superseded}` plus `supersedes`. As-of queries deferred. | Deferral (Q-13) |
| 02 · Policy epochs | Epochs on grants, manifests and compiler | Dropped for the MVP: one database, checks inside the action's transaction, recompilation every run. | Deferral (Q-13) |
| 03 · Isolation | gVisor or microVM; cross-host stop proof | Plain container, no shell, egress only to the gateway, until workers run arbitrary code. | Deferral (R4 F16) |
| 01 · Restore | Restore generations, receipt replay | Deferred past Codegeist. | Deferral (R4 F17) |
| P03 (decision log) | "model-assisted conflict detection" | Semantic conflict detection advisory only; blocking deterministic. | Revision of a proposal (H3) |

## 4. ADR register

Every architecture decision record, old and new, in one table. Full records for the new ADRs follow. Confidence: H high, M medium, L low. "Validation" names the gate or experiment that settles it.

| ADR | Decision (short) | Source | Conf. | Validation status | Revisit when |
| --- | --- | --- | --- | --- | --- |
| A01 | One logical workspace core plus separately supervised execution | 01 | M | Design review | Isolation, independent scaling or team ownership need a service boundary |
| A02 | Typed state in PostgreSQL, versioned Markdown bodies, outbox (outbox deferred, §3.2) | 01, 02 DC-1 | H mechanics / M fit | SQL mechanics measured (02) | Contention, retention or replay needs exceed design |
| A03 | Positive stop, idempotent start by run ID, attempt fencing | 01, 03 | M | Interleaving model (04); Docker smoke (03); MVP form pending Q-03 | Platform cannot confirm termination; workers gain side-effecting tools |
| A04 | Forge as entry and identity adapter; Koinos authority for work; connector authority for provider calls | 01, 03 | M | Docs and source only | Two-site install, FIT validation and actor attribution (G4) |
| A05 | Workspace-first home with personal-agent entry | 01 | L | None | User evaluation |
| DC-2 | Exact current-head lookup, lexical retrieval, bounded typed traversal; vectors only if measured | 02 | M | Paper trace; ch. 06 shows embeddings add little on the T2 relevance task | G5 shows lexical misses with isolation intact |
| DC-3 | App-enforced relationship and action rules in the transaction; RLS deferred for the MVP | 02 | M | RLS probe | Delegated relationships or multi-service policy |
| DC-4 | Filtered snapshots and conditional polling first | 02 | M | Sequence-gap race reproduced | Measured delivery lag or polling load (G7 latency) |
| R1 | Pinned OpenCode behind one adapter; Pi RPC fallback | 03 | H endpoints / M viability | No-provider smoke (03) | G7 fails |
| R2 | Supervised disposable execution unit; sandbox before arbitrary code | 03 | M | Docker smoke | Workers run arbitrary code |
| R3 | One core, separate web and worker processes, DB job queue, polling | 03 | M | None | Queue contention or visible latency |
| R4 | Standalone provider boundary; Forge entry; Jira authority for issues | 03 | M | Docs | Two-installation tests (G4) |
| N1 | Deterministic participation router; no model-based activation in the MVP | 05 §4.1 | M | T1 experiment, local and hosted (06 §6.1, §6.5) | User tests expect unaddressed replies (Q-05); then opt-in agent-forward rooms with atomic Snap questions |
| N2 | Daemons are declarative, versioned, idempotent functions; MVP daemons deterministic and synchronous | 05 §4.2 | M | None | Daemon logic needs multi-step tool use |
| N3 | Models and agents propose decisions; the scope authority commits against the expected head | 05 §4.3 | H | Follows the decision log and A02 mechanics | Auto-approval wanted for some decision classes |
| N4 | Model gateway as the only holder of model credentials, with budgets, spend ceilings and outage classification | 05 §4.4 | M | Gate G8 | Harness cannot use a proxy base URL |
| N5 | Agent turn contract: fresh harness session per run, single Koinos MCP bridge, idempotent tool commands | 05 §4.7 | M | Gate G7 | G7 fails (fallback: structured-output turns) |
| N6 | Information-flow invariant I-1 and release modes R1–R3 | 05 §4.8 | H (principle) / M (fit) | Gate G3 extended; disclosure fixture | A use case needs model discretion over private content |
| N7 | Shared-room session ownership by role, read-only turns for non-controllers, safe checkpoint, approvals independent of leases | 05 §4.9 | M | Gate G1 extended | Users expect any member to instruct the room agent |
| N8 | Intelligence tiering: deterministic where structure answers, a hosted decision model for atomic semantic judgments, hosted LLM only for generative ops; no local models; model judgments advisory; authorization never model-decided | 06 §9 | H (security boundary) / M (bindings) | T1–T6 measured, local and hosted | Measured accuracy, cost or data terms change a binding |
| N9 | One `JudgmentOp` interface and judgment records, in-process; `/v1/systemone` backends with a fallback provider; hardened framing | 06 §10 | M | Framing measured (06 §6.4) | Many services need the same operations |
| N10 | MVP *Musts* use no judgment; two advisory *Should* features (conflict warning, decision chip) on SubQ Snap behind `JudgmentOp` | 06 §12 | M | Snap measured on T3, T4 (06 §6); thresholds not yet fitted on real traffic | Shadow-mode precision on real traffic misses the agreed target; provider capacity or terms |
| N11 | Durable deterministic notifications with priority classes; D19 pinned in-app | 05 §4.5 | H | None | Ranking needed within a class; out-of-app channels |
| N12 | Places, not sessions: Home, House, Room/workroom and Task replace the separate session record; runs stay disposable; House access by full or explicit grant | Discussion with you, Dec 3, 2026 | M | None yet (G1, G3 extended) | Users need several shared non-task threads in one room |

### 4.1 Full records for the new ADRs

**N1 · Deterministic participation router.**
- *Problem.* Who responds to a message, and how agent-to-agent traffic is bounded (original §14, §40, §68; R4 F7).
- *Requirements.* D11 (ordinary conversation must stay usable), D13 (two people address the same agent), D05 and D12 (delegation), "Lightweight. Fast. Simple."
- *Alternatives.* (a) Explicit addressing rules only; (b) rules plus a per-agent relevance classifier; (c) LLM speaker selection as in AutoGen and similar frameworks; (d) rules plus suggestions.
- *Evidence.* R3 §5.1–§5.2 (speak bias, low human agreement, no "nobody" outcome in frameworks); T1 experiment (06 §6.1–§6.2): explicit rules alone reach 0.85 precision at 0.30 recall; local learned methods did not improve on that; SubQ Snap reached 0.95 accuracy with 0.97 recall, but at a realistic 5% base rate only 49–70% of its activations would be wanted.
- *Decision.* (a) for the MVP; (b) with a hosted decision model, as an opt-in agent-forward room mode, is the first post-MVP judgment.
- *Trade-offs.* Missed implicit requests; the user must @-address. No per-message model cost or latency, no visible false replies, fully explainable.
- *Impact.* Router is a pure function in the core; no model dependency on the hot path.
- *Failure scenarios.* Users ignore addressing and feel ignored; a person replies in the wrong thread and the waiting agent is not activated.
- *Confidence.* Medium. *Validation.* T1 measured; user expectation unmeasured. *Revisit.* User tests show expectation of unaddressed replies, or rooms routinely host peer agents with no master.

**N4 · Model gateway.**
- *Problem.* Model keys would sit in workers; no spend ceiling for a publicly installable app; provider outages look like stalls (R4 F6).
- *Requirements.* Credentials stay at the gateway (01), D17 (no per-task prompts removes the human throttle), D18 (recovery must not storm).
- *Alternatives.* Provider keys in the worker; a third-party LLM gateway product; a small in-core proxy.
- *Evidence.* Chapter 03 credential rules; R2/R3 on cost tails and the absence of provider-side per-tenant caps.
- *Decision.* In-core proxy with per-run tokens, pre-call budget reservation, outage classification and a kill switch.
- *Trade-offs.* One more component on the hot path; streaming pass-through must be correct.
- *Impact.* Every model call is attributable to a run and a workspace.
- *Failure scenarios.* Gateway outage stops all agents (acceptable, visible); budget reservation races (single-row counters).
- *Confidence.* Medium. *Validation.* G8. *Revisit.* The harness cannot be pointed at a proxy base URL.

**N5 · Agent turn contract.**
- *Problem.* No defined turn, tool surface or command idempotency; harness history competes with compiled context (R4 F1, F5).
- *Requirements.* D02, D05, D07 (single full harness), D12, D16, D18; MVP step 5.
- *Alternatives.* (a) Long-lived harness sessions per room; (b) fresh session per run with an MCP bridge; (c) structured-output-only turns with post-turn commands; (d) a non-harness tool loop in the core for chat replies.
- *Evidence.* R4 F1/F5; chapter 03 OpenCode review; D07.
- *Decision.* (b); (c) as fallback; (d) only if you choose to revisit D07 (Q-04).
- *Trade-offs.* Recompilation cost every run; dependence on OpenCode's MCP configuration.
- *Impact.* Recovery, transfer and stop operate on runs uniformly.
- *Failure scenarios.* OpenCode ignores tool restrictions; cold start too slow for chat; MCP server unavailable mid-run (run fails visibly and is retried once).
- *Confidence.* Medium. *Validation.* G7. *Revisit.* G7 fails.

**N6 · Information-flow invariant and release modes.**
- *Problem.* Agent-mediated disclosure relies on a human click per answer or on undesigned model judgment (R4 F2).
- *Requirements.* D02, D14, D17; vision: "A permitted answer can help a task while the underlying conversation stays private."
- *Alternatives.* (a) Human release only; (b) model decides what is safe to say; (c) compile-time invariant plus typed declassifiers and owner-approved drafts.
- *Evidence.* R3 §4 (judges steerable; adaptive attacks defeat probabilistic defenses; CaMeL-style information-flow control gives guarantees).
- *Decision.* (c). (b) is rejected as a gate.
- *Trade-offs.* Some answers a model could safely give will need R1 or R3; declassifiers must be built per data type.
- *Impact.* The compiler enforces disclosure; output audience is fixed per run.
- *Failure scenarios.* A declassifier's output itself reveals too much (for example free/busy patterns revealing a recurring medical appointment); audience computed wrongly for an external target such as a Jira issue (symbolic audience required, R4 trace step 8).
- *Confidence.* High for the principle, medium for coverage. *Validation.* Disclosure fixture in G3. *Revisit.* A required use case needs model discretion over private content.

**N7 · Shared-room sessions and control.** Recorded in [05](05-USE-CASES-AND-LIFECYCLE.md) §4.9. Alternatives were person-owned room sessions (contradicts multi-member rooms) and "anyone may instruct" (makes leases meaningless). Confidence medium; validation by interleaving tests added to G1.

**N8 · Intelligence tiering and the security boundary.** Recorded in [06](06-INTELLIGENCE-AND-DECISION-MODELS.md) §4 and §9. The non-negotiable part: authorization, disclosure, ownership and invariants are enforced by code; a model output can add a review or a notice and can never remove a check, grant access or release content.

**N9 · JudgmentOp interface.** Recorded in [06](06-INTELLIGENCE-AND-DECISION-MODELS.md) §10. Alternative was a separate decision service; rejected while all callers live in one core.

**N10 · Judgments in the MVP: none required, two advisory features proposed.** Recorded in [06](06-INTELLIGENCE-AND-DECISION-MODELS.md) §9 and §12. Evidence: every MVP flow traced in [05](05-USE-CASES-AND-LIFECYCLE.md) §5 resolves its judgments deterministically or inside the agent's own turn, so no *Must* depends on a model. Measured firsthand, SubQ Snap 1.2 detects conflicts with an approved decision (precision 0.95, recall 0.98) and decisions in chat (precision 0.81, recall 1.00) at 0.3 s and about $0.01 per 1,000 calls; at P ≥ 0.95 most true cases are still caught with a false-positive rate of 1–3%. Alternatives: (a) no judgment op (the earlier proposal, made before hosted measurement); (b) the two advisory features as *Should* items; (c) also model-based activation in shared rooms. Decision proposed: (b). Revisit if shadow-mode precision on real traffic misses the agreed target, or if provider capacity or data terms fail.

**N12 · Places, not sessions (proposed after our discussion on December 3, 2026).**
- *Problem.* Chapters 01 and 05 carry three overlapping "session" ideas: a conversation, a Koinos session (owner, controller, lease, tasks, drafts) and a harness thread, plus a default shared session per room, personal sessions and forks. The pattern comes from single-user chat and coding harnesses, where a root session spawns child sessions. In a multiplayer workspace it blurs ownership, control and scope, and a child session that inherits its parent's transcript would carry context across scopes (I-1).
- *Requirements.* D02, D03, D11, D12, D15, D18; the product vision's organization, projects, houses, rooms and workrooms; the 05 principle "the room is permanent; the context window is temporary".
- *Alternatives.* (a) Keep sessions as a separate record inside rooms (current 01 and 05). (b) A harness-style session tree in which a root session spawns child sessions. (c) Places are the session: Home, House, Room or workroom, with tasks as the unit of work and runs disposable.
- *Your direction.* (c). A House is a project or a group of people working on something. Private side conversations with a room's agent happen only in the person's Home. Lease and full transfer apply both to room control and to task or workroom ownership. Room access in a House is never implied by the hierarchy: a member holds either a full grant or an explicit grant.
- *Decision (proposed).*
  - **Home.** One per person: personal agent, private memory, personal tasks and drafts. A Home thread may reference a room. Its runs see only what the owner may see in that room plus the Home, and write only to the Home. Content leaves a Home only by release R3, where the owner approves the exact text.
  - **House.** A project or group: members and their grants, shared decisions and policies, agent roster and Director agent.
  - **Room.** Multiplayer conversation with a room master (D18). The room is the session: it carries history, tasks, drafts and checkpoints. A **workroom** is a room created for one large task with selected participants.
  - **Task.** The unit of delegated work: one owner, one agent at a time (D18). Spawning (D12) creates a task or workroom with an explicit brief and compiled context, never a child session that inherits a transcript.
  - **Run.** One disposable harness execution (N5 unchanged). The harness session exists only inside the run.
  - **Grants.** `full`: every non-private room in the House, including rooms created later. `explicit`: named rooms, each with direct or ask-only access (D02). Private rooms always need an explicit invitation, even under a full grant. Nothing flows from a House into a Home, and nothing flows upward without a release.
  - **Control.** A lease or full transfer targets either a room (temporary control, or reassigning the lead role) or a task or workroom (ownership). The safe-checkpoint rule and D15 approval retirement of 05 §4.9 apply unchanged.
  - **Fork** (UC-34) becomes "create an alternative task or workroom" with its own deliverable (D18).
- *Trade-offs.* Fewer concepts, the product's own vocabulary, and scope equal to place, which makes I-1 simpler to enforce. No place keeps a long-lived model context; truth stays in records and every run recompiles, at the same cost as N5. The hierarchy adds a grant table, and "full includes rooms created later" is a policy choice.
- *Impact, if approved.*
  - [01](01-ARCHITECTURE.md): replace the three-lifetimes paragraph; the Session state row becomes room control and task ownership; `POST /v1/sessions/{id}/handoffs/{offerId}/accept` becomes `/v1/rooms/{id}/handoffs/...` and `/v1/tasks/{id}/handoffs/...`; "personal sessions" in the capability table becomes Homes.
  - [05](05-USE-CASES-AND-LIFECYCLE.md): UC-30 (Home thread or room), UC-33 (transfer of room control or of a task or workroom), UC-34 (alternative task or workroom), UC-04 (House with grants), router rule R1 (Home thread replaces personal session); §4.9 rewritten for room control and task ownership; the session state machine is replaced.
  - This chapter: N7 reworded (room control owned by the room-lead role); glossary.
  - Data model: drop `session`; add `house` and `house_grant(principal, house, level full|explicit)`; `room` gains `house_id`, `kind` (`home`, `room`, `workroom`, `private`) and `origin_task_id`; `room_access(principal, room, mode direct|ask_only)` holds explicit grants; `control_lease` and `transfer_offer` target a room or a task. A Home is a room of kind `home` with one owner, so it reuses the message, task and run machinery. The MVP table count stays about the same.
  - Approved decisions: D03 ("personal and room sessions carry their history and working context") is met by Homes, rooms and tasks; D18's "each session or room" reads "each room"; D12 is unchanged in substance. These are readings of approved decisions and need your confirmation (Q-16).
  - Codegeist MVP: one seeded House with one full and one explicit member; a Home with the personal agent for each person; one Home thread that references the demo room; the room-control lease and task transfer already planned. House creation and grant administration screens are Seam.
- *Failure scenarios.* A full grant exposes a sensitive room created later (the `private` kind prevents it); users look for a "new chat" button (a Home thread serves it); a Home run writes into a room (prevented: Home runs get no room-write tools, and releases go through R3).
- *Confidence.* Medium-high for the structure, medium for grant semantics. *Validation.* G1 extended (lease and transfer on rooms and tasks); G3 extended (a Home side conversation leaks nothing into the room; full versus explicit grant fixture). *Revisit.* Users need several concurrent shared conversations in one room that are not tasks.

## 5. Traceability matrix

Status: **Designed** (normative design exists), **Designed (new)** (added in chapter 05), **Partial**, **Unspecified**, **Deferred** (by proposal, needs approval), **Measured** (experiment exists). This re-grades chapter 04's table, which marked several agent-layer items as designed when no design existed (R4 F10).

### 5.1 Approved decisions

| Decision | Requirement (short) | Design location | Validation | Status |
| --- | --- | --- | --- | --- |
| D01 | Unified workspace; Codegeist small; extensible beyond Atlassian | 01 system structure; 05 §2; UI transport seam (R4 F23) | G4 | Designed; transport seam Unspecified |
| D02 | Private rooms; ask-only and direct access | 02 authorization; 05 §4.8 (I-1, R1–R3); 05 §5.4 | G3 + disclosure fixture | Designed (new) |
| D03 | Lease and full transfer; sessions carry history and context | SESSION-HANDOFFS; 05 §4.9; 05 §4.7 (history via records) | G1 extended | Designed (new) |
| D04 | Watchers propagate and intervene on conflicts | 05 §4.2 (deterministic MVP), §4.8 (dependencies); 06 IO-03, IO-04, §12 | G5; G9; T2, T4 measured (Snap 0.89, 0.94) | Designed: declared and manifest-derived dependencies (Must); semantic conflict warnings on SubQ Snap (Should, Q-08); semantic relevance notices Later |
| D05 | Human→team, human→person via agent, agent→agent delegation; suitability | 05 §4.6, §4.7 (`delegate`) | Demo step 1 | Designed (new); skill matching Deferred |
| D06 | Native task manager; leverage Jira | 01, TASK-ASSIGNMENT; P06 | G4 | Designed |
| D07 | Single full harness; lightweight class for watchers | 03; 05 §4.2, §4.7 | G7 | Designed (new) |
| D08 | Context fundamentals | 02 compilation; 05 §4.7–§4.8 | G5 | Designed |
| D09 | Markdown first | 02 | — | Designed |
| D10 | Durable direction for each agent | 05 §4.6 (pinned direction record) | — | Designed (new), minimal |
| D11 | Multipurpose rooms, ordinary conversation | 05 §4.1 (no unaddressed activation) | Q-05 user evidence | Designed (new) |
| D12 | Master spawns scoped subagents | 03 coordinator; 05 §4.7 (`delegate`, depth ≤ 2) | G2, G7 | Designed (new) |
| D13 | Graphical workspace primary; judges complete walkthrough in UI | 01 UI; demo mode Q-09 | G4, G10 | Partial: multi-account feasibility open |
| D14 | Backup reviewer clears hold and publishes | SESSION-HANDOFFS; 02 | G1 | Designed |
| D15 | Fresh approval after full transfer | 05 §4.9 (transfer retires approvals) | G1 | Designed (contradiction fixed) |
| D16 | Named owner for each promised result | TASK-ASSIGNMENT; 05 §4.1 escalation target | Demo step 1 | Designed |
| D17 | Routine work without task-by-task approval | 05 §4.7 (tool grant), §4.8 (R2 standing grants) | G3 ("zero confirmation prompts") | Designed (new) |
| D18 | Master directs restart or reassignment; one agent per atomic task | WORKER-RECOVERY; 03; 05 §4.4 (stop evidence, outage pause) | G2-lite | Designed; stop-evidence form Q-03; standing recovery policy Q-12 |
| D19 | Unknown Jira delivery: notify first, warn of duplicate, offer retry | FEAS; 05 §4.5 (pinned P0 notice) | G4 | Designed; no out-of-app channel in MVP |

### 5.2 MVP demo steps and evidence

| MVP-SCOPE item | Design | Gate | Status |
| --- | --- | --- | --- |
| Two people, separate accounts, same agent | 05 §4.1, §4.9; ROOM-CHAT | G4, G10 | Designed; accounts Q-09 |
| Step 1 · Assignment, suitability, rejection | 05 §4.6 deterministic suitability; TASK-ASSIGNMENT | Demo | Designed (new) |
| Step 2 · Ask-only with provenance; direct read denied; native subtask | 05 §4.7 `ask`, §4.8 R1; 02 | G3 | Designed (new) |
| Step 3 · Decision change, watcher, current decision loaded, hold and override | 05 §4.3, §4.8; 02 compiler | G1, G5 | Designed (new); override grant new |
| Step 4 · Lease, then transfer at safe checkpoint | 05 §4.9; SESSION-HANDOFFS | G1 | Designed (new) |
| Step 5 · Restart with fresh context; artifact; approval; Jira | 05 §4.7; 01 send path; FEAS | G2-lite, G4 | Designed |
| Evidence: current rather than superseded state after restart | 05 §4.7 fresh session; §4.8 dependency index | G5 fixture | Designed (new) |

### 5.3 Non-functional requirements

| Requirement | Design | Validation | Status |
| --- | --- | --- | --- |
| Security and authorization deterministic; model never overrides | 05 §4.7 authority row, §4.8 I-1; 06 §4 | G3; injection items in T1–T6 | Designed (new); Measured: judgment behaviour under injection (06 §6.4) |
| Lightweight, fast, simple | MVP cut §8; deferrals §3.2; no standalone judgment op | G7 latency, G8 cost | Proposed |
| Cost bounded | 05 §4.4 ceilings | G8 | Designed (new) |
| Observability without private bodies | 05 §4.4 records; 04 obligations | G6-lite | Partial |
| Extensibility (connectors, models, judgment backends) | 05 §4.4 static routing; 06 §10 JudgmentOp | — | Designed (new) |

## 6. Risks and assumptions

Ranked by expected damage to the Codegeist submission. Owner of the mitigation is the build team unless stated.

| ID | Risk or assumption | Kind | Likelihood | Impact | Mitigation and trigger |
| --- | --- | --- | --- | --- | --- |
| R-01 | Forge Custom UI → Remote (FIT) → Jira comment POST as the clicking user has never been run end to end | Unverified assumption | Medium | Critical | First build gate; fallback write identity decided within one day of failure |
| R-02 | OpenCode cannot run with exactly one MCP server and everything else disabled, or drifted between v1.19.6 and v2.x | Unverified assumption | Medium | High | G7 spike; fallback structured-output turns; pin a digest-locked binary |
| R-03 | Chat latency through the Forge bridge plus harness cold start feels broken | Unknown | Medium | High | Measure at G7; warm harness process; "working…" status; Forge Realtime invalidation hints |
| R-04 | Judges have one Atlassian account | Likely fact | High | High | Q-09 demo mode |
| R-05 | Public install causes uncontrolled model spend | Risk | Medium | High | Gateway ceilings before the app is shared (G8) |
| R-06 | Comment-property read-back needs per-comment calls | Unverified | Medium | Medium | Test with R-01; fallback match on author, body and creation time |
| R-07 | Hosting unavailable during judging | Risk | Low | Critical | Choose host and budget before submission; uptime check |
| R-08 | Users expect unaddressed agent replies (the T1 annotator labelled 70% of correct activations as implicit) | Product risk | Medium | Medium | Measured remedy exists (Snap caught 25 of 26); opt-in agent-forward rooms after the MVP; observe demo users; Q-05 |
| R-09 | Scope creep from the 65-item use-case inventory | Process risk | High | High | Cut line in §8 with kill criteria |
| R-10 | Free/busy or other declassifier outputs leak by pattern | Design risk | Low | Medium | Coarse slots; owner preview; only if flow (b) is kept |
| R-11 | Hosted model or decision-API churn invalidates thresholds | Known (R1, R2; Snap 1.1 to 1.2 in three weeks) | High (12 months) | Low for MVP | Pin `subq-snap-1.2`; re-certify in shadow mode on change |
| R-12 | LLM-written, single-annotator labels flatter LLM judges in the chapter 06 results | Known limitation | — | Medium | Confidence intervals and slices reported; human second annotator and shadow-mode measurement on real traffic before any threshold ships |
| R-13 | Decision-model provider is a preview service and a data processor: capacity waitlist, outages, inputs kept up to 60 days unless zero retention is arranged | Primary docs (06 §7, §11) | Medium | Medium | Advisory features only; fail-safe defaults; fallback System One provider; zero retention requested; customer consent before production |
| R-14 | Text in the workspace steers a judgment (injection) | Measured: 9 of 29 planted instructions followed with plain framing, 0 of 29 with hardened framing (06 §6.4) | Medium (adaptive attacks) | Low (advisory effects only) | Hardened framing; candidates from permissions; judgments never suppress a rule-mandated notice |
| A-01 | Rooms are small enough for full-snapshot polling | Assumption | — | — | Revisit at 50+ concurrent viewers per room |
| A-02 | The demo can have one person play several roles where needed | Assumption | — | — | Verify in the script |
| A-03 | An LLM-written comment quotes released wording faithfully | Assumption | — | — | Human review before publish (existing gate) |

## 7. Feasibility experiments and validation gates

### 7.1 Experiments performed

| Experiment | Chapter | Result |
| --- | --- | --- |
| PostgreSQL concurrency probe (guarded updates, claims, RLS, sequence gaps) | 02, [experiments/postgres_concurrency.py](experiments/postgres_concurrency.py) | Mechanics observed |
| Interleaving model of claims and starts | 04 | Exclusive transitions hold by construction (R4 F10 notes this is close to a tautology) |
| Docker duplicate-name and stop smoke | 03 | Duplicate rejection observed |
| OpenCode no-provider endpoint smoke | 03 | Endpoints respond; no model run |
| Intelligence benchmarks T1–T6: 719 labelled cases; local baselines (rules, classical ML, embeddings, cross-encoders, NLI, small LLMs) and hosted SubQ Snap 1.2 and Savant 1.4, with repeat, order, polarity, injection, latency and cost | 06, [experiments/intelligence/](experiments/intelligence/) | Measured (06 §6–§8) |

### 7.2 Gates

| Gate | Scope for Codegeist | Acceptance |
| --- | --- | --- |
| G1-lite | Interleavings of lease expiry, approval, draft edit, hold, dispatch claim and transfer on the real database | One winner per exclusive transition; zero stale claims |
| G2-lite | Single host: abort, observe exit, revoke gateway token, fence; restart from checkpoint | No overlapping accepted results; replacement inherits no secret |
| G3 | Two installations; private and public fixtures; disclosure fixture for I-1; injected instruction in a seeded document | Zero leaks; routine work has zero confirmation prompts |
| G4 | Two sites; genuine comment as the user; dropped response; D19 | One send by default; uncertainty surfaced first |
| G5-lite | Superseded decision in history; restart; compiled context cites the current head | Zero stale high-impact actions in the fixture |
| **G7 (new)** · Agent turn | Fresh OpenCode session per run with only the Koinos MCP server; `get`, `reply`, `save_draft`, `delegate`; idempotent replay; cold and warm latency | Tools restricted as configured; replay creates no duplicates; warm p95 time to first visible progress agreed with you |
| **G8 (new)** · Gateway | Per-run token; budget exhaustion; provider 429 and 5xx; kill switch | Spend stops at the cap; outage pauses rather than recovers |
| **G9 (new)** · Judgment ops (conflict warning and decision chip if Q-11 is approved) | Chapter 06 datasets: **first pass done on SubQ Snap** (T1–T6, repeat, order, polarity, injection); still needed: a human second annotator, shadow mode on demo traffic | Precision target per op agreed before shipping (proposed: at most 1 false warning in 4 at the chosen threshold); zero authorization effects; hardened framing on |
| **G10 (new)** · Demo identity | Judge path with one account under demo mode, plus a three-account recording | Walkthrough completes in the UI; simulated personas clearly labelled |
| G6 | Scale and operability | Deferred past Codegeist except spend and queue-age monitoring |

## 8. MVP and evolution

### 8.1 Three tiers

| Tier | Contents |
| --- | --- |
| **MVP (Codegeist)** | Forge page and Remote with FIT; installation-scoped workspace; about 15 tables (workspace, principal, room, room_role, agent_definition, conversation with scope sequence, message, task, attempt/run, manifest, artifact_revision, decision_revision, publication, hold, approval, action, job, notice); deterministic router; agent turn contract with fresh sessions and the MCP bridge; model gateway with ceilings; draft revisions; synchronous dependency watcher and dispatch gate; hold and backup clear (D14); lease and transfer with D15 retirement; atomic dispatch claim; Jira comment as the user with property marker; D19 pinned notice; abort, fence and restart from checkpoint. |
| **Architecturally supported (Seam)** | Delegation chains beyond one level; R2 declassifiers beyond the fixture; R3 private drafts; daemon runtime with outbox; relevance notices and duplicate suggestions through the JudgmentOp interface (conflict warnings and the decision chip are *Should* items if Q-11 is approved); digests; opaque cursors; RLS; bitemporal decisions; standalone UI transport; inbound Jira sync. |
| **Deferred** | Memory extraction; external agents and A2A; restore generations; blob pipeline; Yjs; gVisor or microVM; cross-host stop proof; Confluence, Rovo and Bitbucket beyond optional reads; learned routers; agent-forward rooms (model-based activation, first post-MVP judgment). Never: local model serving (your direction). |

### 8.2 Codegeist cut and gates (proposal; dates move with approval)

Must, Should and Could follow R4 §8, adjusted for this pass.

- **Must:** everything in the MVP tier above.
- **Should (if Must is green by Dec 15):** room master delegating "verify" to a QA agent through `delegate` with a returned finding; the ask-only denial against the Backend room through R1.
- **Should (judgments, if Q-11 is approved):** the `JudgmentOp` seam (provider by configuration; Snap measured) with two advisory features, conflict warnings (D04) and the **Record?** decision chip; about two to three days; first to cut if the schedule slips.
- **Could:** the `freebusy` declassifier on a seeded calendar fixture (flow 5.3); Forge Realtime invalidation hints.

| Proposed date | Gate | If it fails |
| --- | --- | --- |
| Approval + 3 days (target Dec 6) | Walking skeleton on two sites: page → Remote → Postgres → message round trip; Jira comment as the clicking user with property; bridge latency measured | Decide fallback write identity within one day |
| + 3 days (Dec 9) | G7 agent turn and G8 gateway | Structured-output turns; adjust demo script |
| Dec 13 | Handoffs, holds, approvals, dispatch, D19 with three accounts | Cut lease or transfer from the live demo, keep in video |
| Dec 16 | Dependency watcher, restart from checkpoint; optional delegation | Show the watcher only; cut delegation |
| Dec 17 | Feature freeze | — |
| Dec 18–20 | Rehearsal, second-site install, demo mode, setup docs, video | — |
| Dec 21 | Internal submission | — |
| Dec 22, 12:00 PT | Codegeist deadline (Dec 23, 01:30 IST) | — |

### 8.3 Evolution triggers

| Trigger | Change |
| --- | --- |
| Real customer data | RLS, retention classes, audit export, provider data-class restrictions |
| Workers run arbitrary code or hold tools with side effects | gVisor or microVM; cross-host stop proof; egress policy |
| More than one asynchronous consumer | Outbox and consumer progress (chapter 02) |
| A judgment op is enabled beyond the demo | Its dataset, a human second annotator, G9, shadow mode on real traffic, judgment records, fallback provider, re-certification on model change |
| Users ask for "as of" answers | Bitemporal decisions |

## 9. Decisions requiring your approval

Each item states the recommendation; nothing is assumed approved.

| ID | Decision | Recommendation | Why it needs you |
| --- | --- | --- | --- |
| Q-01 | Adopt the Codegeist cut and gate structure in §8.2 | Adopt; approve by Dec 4–5 to keep the gates | Scope and schedule |
| Q-02 | When a released source decision is superseded, may recipients see "source updated, re-release pending"? | Yes; it discloses the fact of change, not content | Disclosure policy |
| Q-03 | For a worker with no tools or credentials, does "abort acknowledged or process exited, plus gateway token revoked" satisfy D18's confirmed stop? | Yes for the MVP; full positive stop when workers gain side-effecting tools | Interprets an approved decision |
| Q-04 | Agent turn path | OpenCode fresh session plus single MCP bridge (N5); fallback structured-output turns. A non-harness chat loop would revise D07 and is not recommended unless G7 fails badly | Touches D07 |
| Q-05 | Unaddressed messages in shared rooms activate no agent in the MVP; opt-in "agent-forward" rooms (decision-model activation; Snap measured at 0.95 accuracy) as the first post-MVP judgment | Adopt; collect user evidence in the demo | Product behaviour (D11) |
| Q-06 | Agent-to-agent limits: depth ≤ 2, ≤ 3 asks per task, one open ask per pair; escalate to the accountable owner | Adopt as starting defaults | Product behaviour |
| Q-07 | Personal-agent releases: standing grants for typed declassifiers (R2) vs a tap per answer | Standing grant for free/busy only; everything else per answer | Privacy default |
| Q-08 | MVP watcher covers declared and manifest-derived dependencies (Must) plus advisory semantic conflict warnings through `JudgmentOp` (Should; provider by configuration) | Adopt. This replaces the earlier proposal to defer D04's semantic part; the measured conflict detector makes it buildable | Keeps D04 whole as a warning; blocking stays deterministic |
| Q-09 | Judge path: install-flagged demo mode in which the judge's real account publishes and other personas are labelled simulated principals; plus a three-account video | Adopt; persona switching impossible outside demo-flagged installations | D13 feasibility |
| Q-10 | Which provider and model to configure for the demo's agent turns, with spend ceilings. The harness stays model-agnostic (Q-15); this is a configuration choice, not architecture | Any provider OpenCode and the gateway support; ceilings per installation per day | Cost, keys and data terms |
| Q-11 | `JudgmentOp` seam with two advisory *Should* features (conflict warning, decision chip); the provider is configuration, SubQ Snap being the one measured; demo uses test fixtures only (N10) | Adopt | Scope |
| Q-15 | Record your direction in the decision log as D20: "Koinos is model-agnostic. The product is the harness; models are replaceable providers behind the gateway and the judgment interface, chosen by configuration. No models run locally." | Adopt with this wording | Decision log |
| Q-12 | Standing recovery policy as the master's direction: restart once after confirmed stop, then escalate | Adopt | Interprets D18 |
| Q-13 | MVP deferrals of chapter 02 mechanisms (cursors, RLS, outbox, policy epochs, bitemporality) | Adopt, keep as architecturally supported | Reverses earlier recommendations |
| Q-14 | After approval, write a short normative build spec (glossary, DDL, transition tables, endpoints, tool list, sequence diagrams) before implementation | Adopt | Process |
| Q-16 | Adopt N12, places not sessions, including: (a) private rooms excluded from full House grants; (b) a full grant covers rooms created later; (c) D03 and D18 read as in N12 | Adopt; then revise 01, 05 and the data model before the build spec | Reinterprets D03 and D18; changes the data model |

## 10. Glossary

| Term | Meaning in chapters 05–07 |
| --- | --- |
| Room master | The room's coordinating agent (D18). Called room agent or master elsewhere. |
| Coordinator | Core component that admits tasks, attempts and runs and enforces depth and budgets. |
| Supervisor | Process that starts, observes and stops execution units. |
| Run | One harness execution with its own ID, token and fence: a chat reply or one task attempt. |
| Attempt | A numbered try at an atomic task (D18). One attempt may include several runs. |
| Session | The Koinos record of conversation, tasks, drafts and checkpoints that a person or room owns and controls. Not the harness session. If N12 is approved, this record is replaced by rooms (room control) and tasks (ownership). |
| Home (proposed, N12) | A person's private place: personal agent, private memory, private side conversations about rooms. |
| House (proposed, N12) | A project or group of people working on something; holds members, full or explicit grants, shared decisions and agents. |
| Workroom (proposed, N12) | A room created for one large task with selected participants. |
| Control | Right to issue instructions that create or modify tasks and drafts in a session. |
| Daemon / watcher | Non-interactive system agent (D07). MVP watchers are deterministic SQL rules. |
| Judgment op | A typed, versioned, advisory decision computed by a rule, model or human ([06](06-INTELLIGENCE-AND-DECISION-MODELS.md) §10). |
| Release | A record that lets derived content cross from a private scope to an audience. |
| Declassifier | A deterministic function whose output schema is the only thing disclosed (release mode R2). |
| Seam | Not built in the MVP, but the MVP keeps a named interface so it can be added without redesign. |
