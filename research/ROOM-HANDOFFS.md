# Markdown-first room handoffs

Research note, 27 November 2026. Markdown-first is agreed. The following room protocol and retrieval methods are candidates to compare.

## From a project goal to a frontend result

The Director owns the goal, boundaries and acceptance criteria delegated to Frontend. It can select an existing Frontend room and lead or request a scoped workroom for a distinct audience or effort. Koinos checks the assignment and grants, persists a parent task and brief, and makes them available before activating the lead. Repeated delivery of the same assignment should reopen the same task. A room outlives an individual model run.

The receiving lead reads the goal, the relevant approved references and its allowed actions. It can ask for clarification, record a local plan, do small work directly or delegate bounded subtasks. Each worker receives its assignment, permitted context and expected output. A further level of delegation follows the same rule and stays within the originating grant. Workers return artifacts, checks and blockers by reference. The lead reviews them against the brief and reports completion or escalation to the Director. Changes to a shared requirement go through its owner. References to current records and receipts of the versions actually used serve different purposes.

Anthropic's orchestrator-worker account reports duplicate effort from vague assignments and describes persisting artifacts directly. EntCollabBench evaluates cross-role workflows against actual state changes, and identifies weaknesses in delegation and closure. These findings motivate explicit briefs and reviewable results. Neither establishes the ideal number of rooms or subagents for Koinos. [Anthropic engineering report](https://www.anthropic.com/research/multi-agent-research-system) · [EntCollabBench](https://arxiv.org/abs/2605.08761)

## Worked example — Announcing a community event

A group planning a community event asks its main agent to coordinate the announcement. The communications room receives the goal, audience, approved event details and review requirement. Its lead delegates copywriting to one worker. The venue room separately handles negotiations.

| Moment | What the participant needs | Expected result |
| --- | --- | --- |
| Draft | The writer receives the event title, tone, approved venue A, revision 1, and a draft-only assignment. | Return the draft and the revision used. The venue negotiation stays scoped to its room. |
| Missing detail | The writer needs wheelchair-access information. | Ask the venue lead for an approved answer. Keep the question open until a permitted answer arrives. |
| Private proposal | The venue room discusses venue B. | The announcement still uses approved venue A. The proposal is visible only to its authorized participants. |
| Approved change | The organizer approves venue B for immediate use, with a shareable location reference. | Flag the draft based on revision 1 for review. Refresh the address and verify whether the earlier accessibility answer also depended on venue A. |
| Offline handover | A different editor resumes the task the next day. | Recheck the editor's grants, carry forward the draft, retrieve revision 2 and preserve the open accessibility question. Publication requires the designated publisher's authority. |

The walkthrough exposes a dependency inside a single draft. A venue change can invalidate both an address and a previously confirmed accessibility answer while leaving the event title intact. A whole-document revision check can conservatively flag the draft. Claim-level links may narrow the review but take more work to maintain. Compare both on missed corrections, unnecessary reviews, latency and authoring effort. No benchmark has been run.

### Revising the invitation after the venue changes

Candidate workflow: the watcher flags the affected invitation. A reviewer reads the previous draft, the approved change and current venue information. It records direct replacements, dependent statements awaiting evidence, preserved editorial choices and any new instructions the recipient needs. The writer can then edit a few lines, replace a section, or generate a fresh draft from the verified brief. Check the resulting draft for stale claims, invented details and lost commitments before it goes to the publisher. A review step can run within a worker or use a delegated checker when the work warrants it.

FRUIT studies updating an existing article with new evidence. RARR studies targeted correction while preserving other text. EditPropBench distinguishes direct edits, implicit downstream obligations and unrelated content. Its hardest synthetic manuscript cases still yielded missed downstream revisions. These findings motivate impact review. A fresh composition from the same verified brief remains an experimental alternative. [FRUIT](https://aclanthology.org/2022.naacl-main.269/) · [RARR](https://aclanthology.org/2023.acl-long.910/) · [EditPropBench](https://arxiv.org/abs/2605.02083)

Compare a venue-only rename, a move with unknown accessibility, and a switch to an online event. Score required corrections, newly required instructions, unsupported promises, lost valid details, time and model calls. Record unknowns separately from completed fixes.

### Finding the invitation and its evidence

Candidate for the first experiment. When the writer saves an invitation, keep a stable reference from the event task to its current draft and record the venue decision and revision used. A small index can look up this relationship in either direction. An approved venue change identifies the event and decision. The watcher uses the index to notify the responsible room. The checker opens the current draft and the approved update. A supplied replacement draft is a third input until accepted. If a link is missing, search the permitted event folder and task records, confirm the document's identity with its owner if ambiguous, and repair the link. A recent timestamp alone cannot establish which draft is current.

Read a short invitation in full to catch indirect wording such as “use the side entrance.” Fetch supporting records on demand for each affected claim. Search scoped archives by name or meaning when a reference is missing, verify that evidence applies to the current venue, and route an unanswered question to the venue lead. A private source may yield an approved answer through ask-only access. Recheck the draft and decision revisions before saving so a concurrent RSVP edit survives. On a long document, compare section-first retrieval with a wider consistency pass.

Claude Code demonstrates loading referenced material on demand. Bazel's Skyframe provides a separate engineering precedent for tracking declared inputs and finding affected outputs. Prose can contain implicit dependencies, so a recorded link identifies a candidate for review and does not settle individual edits. EditPropBench tests the latter problem in manuscripts. Compare direct links plus scoped search with search alone and full permitted history. Include an unlinked draft, an archived near-duplicate, a mid-edit update, and an unsupported access claim. Measure correct draft selection, indirect changes caught, unsupported claims, retrieval time, and amount of text read. This combination has not been benchmarked in Koinos. [Anthropic context engineering](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents) · [Bazel Skyframe](https://bazel.build/reference/skyframe) · [EditPropBench](https://arxiv.org/abs/2605.02083)

## Workspace direction during a handoff

One candidate is a short, versioned `KOINOS.md` with a project objective, owners, delegation boundaries, escalation path and references to active decisions. A room could add local guidance within its scope. A task brief would identify the deliverable and record which revisions informed the assignment. The runtime would resolve accessible guidance on join, resume and transfer. An authorized owner could approve a direction change, with watchers identifying impacted work. Scoped change signals could trigger a refresh, with an independent revision and permission check before affected tool actions.

In the Checkout walkthrough, the project permits guest orders, Backend owns the contract, and Frontend owns the form. If Backend privately proposes a change, Frontend continues with the approved contract. Once an approved revision takes effect, an online Frontend worker can refresh from a scoped signal. An offline worker can detect the missed revision at resume. If local guidance conflicts with project direction, the worker holds the affected action and asks the designated owner to resolve the discrepancy. This is a paper walkthrough. The comparison still needs to measure stale actions, false holds and update latency.

## Three research comparisons — Lookup, rationale and routing

| Question | Candidate method | Evidence and evaluation |
| --- | --- | --- |
| What applies now? | Direct lookup of a decision ID, approved revision, effective interval and authority. Build a small current-state index if scanning Markdown proves costly. Verify freshness at a consequential action. | ADRs preserve accepted and superseded decisions. LEDGER evaluates rule-based current-value resolution. Test a private proposal, future-effective approval and late older update. [ADR practice](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions) · [LEDGER](https://arxiv.org/abs/2611.20927) |
| Why did it change? | Start with the approving record, its rationale and permitted evidence. For gaps, compare keyword and semantic search of scoped archival Markdown and order the evidence by time. Mark an undocumented reason as unknown. | T-Mem explores reconstruction of time-ordered evidence from multi-party conversations. Grade the reason, its source, its scope and the distinction between a proposal and an approval. [T-Mem](https://arxiv.org/abs/2610.12874) |
| Who needs to know? | Use verified task dependencies, owners and subscriptions to find recipients. Watchers can propose additional impact for review. Deliver scoped version signals and fetch the permitted update on demand. | COLLABMEM probes routing and access independently. Compare fan-out, missed tasks, irrelevant alerts and delivery latency. Test duplicate signals and an offline room. For database-owned revisions an outbox can make the change and pending notification durable together. For file-owned revisions compare replay from durable file revisions plus reconciliation. [COLLABMEM](https://aclanthology.org/2026.emnlp-main.1194/) · [Transactional outbox](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html) |

Run the same Checkout fixture with a file-owned revision history and with a structured authority store exposed as Markdown. Keep grants, task links and inputs identical. Compare time to retrieve the right version, supported rationale, authorized recipient coverage, time from change to refresh, and whether the next action used current state. This note documents a design walkthrough. Performance and delivery guarantees await measurement.
