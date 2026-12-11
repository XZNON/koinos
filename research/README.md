# Koinos research

Koinos is a persistent workspace where humans and agents coordinate real work across teams, private conversations, and connected tools. The workspace retains history and authoritative state. Each execution receives a fresh, scoped view of what it needs.

| Document | What it covers |
| --- | --- |
| [Product vision](PRODUCT-VISION.md) | The original thesis and the organizational product it became |
| [Decision log](DECISIONS.md) | Approved product decisions and provisional technical choices |
| [Next-session handoff](NEXT-SESSION.md) | Current agreements, open handoff decisions, and the next Codegeist validation |
| [Architecture proposals](ARCHITECTURE-PROPOSALS.md) | Candidate models for context, authority, sessions, routing, and execution |
| [Technical architecture review](architecture/01-ARCHITECTURE.md) | Consolidated lifecycle, data and runtime designs, ADRs, experiments, independent review and next decisions |
| [Use cases and lifecycle](architecture/05-USE-CASES-AND-LIFECYCLE.md) | Second pass: 65 use cases with MVP tiers, cross-case collisions, participation router, daemons, decision capture, model gateway, agent turn contract, disclosure invariant and shared-session control |
| [Intelligence and decision models](architecture/06-INTELLIGENCE-AND-DECISION-MODELS.md) | Which operations need a model; firsthand evaluation of the SubQ Snap decision model against a general LLM and local baselines on 719 labelled cases; economics, security boundary and integration design |
| [Review, ADRs and decisions](architecture/07-REVIEW-ADRS-AND-DECISIONS.md) | What changed under challenge, consolidated ADR register, traceability matrix, risks, gates, MVP cut and the decisions awaiting approval |
| [MVP scope](MVP-SCOPE.md) | The proposed Codegeist slice, demo, and acceptance evidence |
| [Research roadmap](RESEARCH-ROADMAP.md) | Areas A–I, benchmark cases, and measurements |
| [Phase A research](PHASE-A-CONTEXT-FUNDAMENTALS.md) | Initial findings, context record proposal, and first comparison fixture |
| [Context and decision-flow survey](CONTEXT-AND-DECISION-FLOW-SURVEY.md) | Current papers, systems precedents, and benchmark implications |
| [Paper-by-paper feature review](CONTEXT-PAPER-FEATURE-REVIEW.md) | What each paper covers and how to test the features in Checkout |
| [Graph memory study](GRAPH-MEMORY.md) | Graph approaches, applicability, access boundaries, and a controlled comparison |
| [Room handoffs](ROOM-HANDOFFS.md) | A proposed Markdown-first delegation flow and methods for current state, rationale and routing |
| [Room chat](ROOM-CHAT.md) | Two people addressing one agent, reply order, follow-ups and shared context |
| [Session handoffs](SESSION-HANDOFFS.md) | Temporary control, same-session ownership transfer, a pending send and audience-specific clearance |
| [Task assignment](TASK-ASSIGNMENT.md) | Who can grant a handoff, who owes the draft, and what changes the Jira assignee |
| [Delegated QA](DELEGATED-QA.md) | A team agent accepting work, sharing it with people or other agents, and returning a reviewable result |
| [Worker recovery](WORKER-RECOVERY.md) | How the room master resumes saved work and enforces one agent per atomic task |
| [Codegeist](CODEGEIST.md) | Forge, Atlassian candidates, submission requirements, and bonus options |
| [Codegeist handoff feasibility](CODEGEIST-HANDOFF-FEASIBILITY.md) | OpenCode source review, Forge and Jira permissions, and a proposed three-account demo |
| [Agent model](AGENT-MODEL.md) | How harnesses define agents and subagents, mapped onto Koinos invariants; proposal in issue #84 |
| [Agentic workflow](AGENTIC-WORKFLOW.md) | How we build Koinos: Opus orchestrator, planner/implementer/reviewer subagents, slices, gates and context management, modeled on KnowScroll |
| [G7 first pass](architecture/experiments/g7/RESULTS.md) | OpenCode on SubQ through a single MCP bridge: tool calling, latency and the Code Mode egress finding |
| [Open questions](OPEN-QUESTIONS.md) | Risks and decisions the research must resolve |
| [Original idea](references/idea_AGENTS%282%29.md) | Verbatim uploaded Markdown, including its original proposals and research notes |

The original upload is the source for the broad vision. The decision log records later agreements. The handoff walkthrough and Codegeist feasibility note record the latest proposals for pending work and session continuity. [Hackathon Idea Link](https://chatgpt.com/c/6b03dad7-afb4-83ee-ad67-0d9930324742)

## Architecture package map

The brief for the second architecture pass asked for twenty sections. They map to the package as follows.

| Required section | Where |
| --- | --- |
| 1 Executive summary | [01](architecture/01-ARCHITECTURE.md#executive-summary), [06 §0](architecture/06-INTELLIGENCE-AND-DECISION-MODELS.md#0-answers-in-brief), [07 §2](architecture/07-REVIEW-ADRS-AND-DECISIONS.md#2-what-was-challenged-and-what-changed) |
| 2 Product understanding | [05 §1](architecture/05-USE-CASES-AND-LIFECYCLE.md#1-what-koinos-is-in-one-page), [Product vision](PRODUCT-VISION.md) |
| 3 Use-case inventory | [05 §2–§3](architecture/05-USE-CASES-AND-LIFECYCLE.md#2-use-case-inventory), [06 §2](architecture/06-INTELLIGENCE-AND-DECISION-MODELS.md#2-inventory-of-intelligence-operations) |
| 4 Existing system assessment | [04](architecture/04-REVIEW-AND-VALIDATION.md), [07 §2.2–§3](architecture/07-REVIEW-ADRS-AND-DECISIONS.md#22-findings-of-the-independent-review-and-their-disposition) |
| 5 Research findings | [01](architecture/01-ARCHITECTURE.md), [03 §1](architecture/03-RUNTIME-AND-INTEGRATIONS.md), [06 §3](architecture/06-INTELLIGENCE-AND-DECISION-MODELS.md#3-research-findings) |
| 6 Comparisons | ADR tables in [01](architecture/01-ARCHITECTURE.md)–[03](architecture/03-RUNTIME-AND-INTEGRATIONS.md); [06 §6–§9](architecture/06-INTELLIGENCE-AND-DECISION-MODELS.md#6-experiment-results) |
| 7 High-level architecture | [01](architecture/01-ARCHITECTURE.md#system-structure) plus additions in [07 §3.1](architecture/07-REVIEW-ADRS-AND-DECISIONS.md#31-additions) |
| 8 Subsystem designs | [02](architecture/02-DATA-CONTEXT-AND-AUTHORIZATION.md), [03](architecture/03-RUNTIME-AND-INTEGRATIONS.md), [05 §4](architecture/05-USE-CASES-AND-LIFECYCLE.md#4-subsystems-the-first-package-left-implicit), [06 §10](architecture/06-INTELLIGENCE-AND-DECISION-MODELS.md#10-integration-design) |
| 9 Contracts and invariants | [01](architecture/01-ARCHITECTURE.md#states-and-system-contracts), [05 §4.7–§4.9](architecture/05-USE-CASES-AND-LIFECYCLE.md#47-agent-turn-contract-and-the-koinos-tool-bridge), [06 §4](architecture/06-INTELLIGENCE-AND-DECISION-MODELS.md#4-security-boundary-proposed-as-normative) |
| 10 Lifecycle flows | [01](architecture/01-ARCHITECTURE.md#user-and-application-lifecycle), [05 §5–§6](architecture/05-USE-CASES-AND-LIFECYCLE.md#5-end-to-end-flows-not-covered-by-chapters-0104) |
| 11 Data, context and state | [02](architecture/02-DATA-CONTEXT-AND-AUTHORIZATION.md), [05 §4.8](architecture/05-USE-CASES-AND-LIFECYCLE.md#48-information-flow-invariant-and-release-modes) |
| 12 Security and permissions | [02](architecture/02-DATA-CONTEXT-AND-AUTHORIZATION.md#authorization-isolation-and-information-lifecycle), [05 §4.8–§4.9](architecture/05-USE-CASES-AND-LIFECYCLE.md#48-information-flow-invariant-and-release-modes), [06 §4](architecture/06-INTELLIGENCE-AND-DECISION-MODELS.md#4-security-boundary-proposed-as-normative) |
| 13 Failure and recovery | [01](architecture/01-ARCHITECTURE.md), [03 §2](architecture/03-RUNTIME-AND-INTEGRATIONS.md#2-execution-and-supervision), [05 §4.4](architecture/05-USE-CASES-AND-LIFECYCLE.md#44-model-gateway), [Worker recovery](WORKER-RECOVERY.md) |
| 14 Performance and scale | [04 gates](architecture/04-REVIEW-AND-VALIDATION.md#empirical-gates-and-measurement), [06 §7–§8](architecture/06-INTELLIGENCE-AND-DECISION-MODELS.md#7-latency-and-availability) |
| 15 ADRs | [07 §4](architecture/07-REVIEW-ADRS-AND-DECISIONS.md#4-adr-register) (consolidated register) |
| 16 Risks and assumptions | [07 §6](architecture/07-REVIEW-ADRS-AND-DECISIONS.md#6-risks-and-assumptions) |
| 17 Feasibility experiments | [07 §7](architecture/07-REVIEW-ADRS-AND-DECISIONS.md#7-feasibility-experiments-and-validation-gates), [experiments](architecture/experiments/) |
| 18 MVP and evolution | [07 §8](architecture/07-REVIEW-ADRS-AND-DECISIONS.md#8-mvp-and-evolution), [06 §12](architecture/06-INTELLIGENCE-AND-DECISION-MODELS.md#12-mvp-recommendations) |
| 19 Traceability matrix | [07 §5](architecture/07-REVIEW-ADRS-AND-DECISIONS.md#5-traceability-matrix) |
| 20 Outstanding questions | [07 §9](architecture/07-REVIEW-ADRS-AND-DECISIONS.md#9-decisions-requiring-your-approval), [Open questions](OPEN-QUESTIONS.md) |
