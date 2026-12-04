# Koinos research handoff · December 3, 2026

Start in `C:\Users\XZNON\koinos`. Koinos is a UI-first, multipurpose multiplayer agent workspace. Codegeist is the first software-team demo. The repository contains research notes and the original idea. Implementation and Koinos benchmarks have yet to begin.

Start with the [decision log](DECISIONS.md), [session handoff comparison](SESSION-HANDOFFS.md), and [Codegeist handoff feasibility](CODEGEIST-HANDOFF-FEASIBILITY.md). The [research index](README.md) links to the original upload, context research, and the A–I roadmap.

## Latest research

**Second architecture pass, ready for joint review.** Three new chapters extend the package without changing approved decisions. [Use cases and lifecycle](architecture/05-USE-CASES-AND-LIFECYCLE.md) inventories 65 use cases with MVP tiers and designs the parts the first package left implicit: participation router, daemons, decision capture, model gateway, agent turn contract, the disclosure invariant and shared-session control. [Intelligence and decision models](architecture/06-INTELLIGENCE-AND-DECISION-MODELS.md) asks where Koinos needs a model at all. It covers research on typed decision APIs and a firsthand run of SubQ Snap on 719 labelled cases, against a general LLM and local baselines, plus economics and the security boundary. By your direction, Koinos is model-agnostic: the harness is the main work, models are replaceable providers chosen by configuration, and none run locally. The MVP's required path stays deterministic, and two advisory features on Snap are proposed: conflict warnings and a decision chip. [Review, ADRs and decisions](architecture/07-REVIEW-ADRS-AND-DECISIONS.md) records what changed under challenge and holds the consolidated ADR register, traceability matrix, risks, gates and MVP cut. Its §9 lists decisions Q-01 to Q-16 that need your approval before implementation planning, including the proposed ADR N12 (Q-16), which replaces separate sessions with places: Home, House, Room or workroom, and Task. The [research index](README.md#architecture-package-map) maps the brief's twenty required sections to these documents.

The consolidated architecture is ready for joint review. Its four chapters cover the architecture and full lifecycle, data and permissions, runtime and integrations, and independent review with empirical gates. The candidates keep the approved product decisions in force. Initial database and harness probes provide scoped evidence, with live validation tracked separately. [Technical architecture review](architecture/01-ARCHITECTURE.md)

The current discussion is the application architecture and lifecycle. Start with the product map, the room and personal-session entry points, and the end-to-end flow from conversation to durable work. The first architecture pass brings the existing rules together in one logical diagram and walkthrough. [Architecture and lifecycle](ARCHITECTURE-PROPOSALS.md)

The working demo design has the room master resume an interrupted atomic task from saved evidence after the runtime confirms that its previous worker stopped. The latest area G walkthrough covers a lost reply after an approved Jira comment was submitted. [Worker recovery](WORKER-RECOVERY.md) · [Jira delivery recovery](CODEGEIST-HANDOFF-FEASIBILITY.md#when-jira-receives-a-comment-and-its-reply-goes-missing)

Asha owns the session and can publish in the proposed fixture. Ben has paused the invitation to edit, and Casey was absent. D03 establishes temporary control and full transfer. D14 allows a backup reviewer with both permissions to clear the pause with a reason and separately confirm sending. Guest clearance comes from the disclosure owner. D15 requires fresh approval of a pending send after every full transfer, even for identical wording and recipients.

## Next decisions and validation

**Discuss first.** Review the workspace entry and room/session model, proposed topology, authority for private releases, and Codegeist proof. The architecture package has the review questions and validation gates. The earlier cases below remain reference scenarios.

The current area G case gives a QA lead agent responsibility for returning an answer to Checkout. D16 and D17 are approved. People and agents can own work, share pieces and complete routine tasks without special permission or repeated approval. The walkthrough distinguishes missing input, existing access, and a decision to release or publish material.

1. D19 settles the uncertain Jira delivery case. Give the user a top-priority notification, explain the possible duplicate and offer the publisher a retry. For later validation, check that the alert appears promptly and changes to **Posted** if the original comment is found. [Jira delivery recovery](CODEGEIST-HANDOFF-FEASIBILITY.md#when-jira-receives-a-comment-and-its-reply-goes-missing) · [Worker recovery](WORKER-RECOVERY.md)
2. Review the proposed demo with one shared session, three accounts, one Jira issue and one real comment. Confirm whether the comment represents the write you want to showcase. OpenCode is the drafting candidate, with Koinos enforcing the handoff and action rules and Forge Remote invoking Jira as the approver.
3. When implementation is authorized, run the pinned OpenCode worker through abort and restart with the same saved session, then install the Forge app on a second Jira site and verify caller attribution, denied writes, clearance and restart recovery. See the feasibility note for the full validation list.

The user will decide when to begin implementation. Keep the original upload intact. Leave Git commits and pushes to a separate explicit request.

**Timing:** the official cutoff is December 22, 2026 at noon Pacific, or December 23 at 1:30 a.m. India time. December 21 is a suggested internal submission target. Allow time for a judge installation link and instructions, a public YouTube video under five minutes, and the Devpost submission. [Official rules](https://codegeist2026.devpost.com/rules) · [Submission requirements](https://codegeist2026.devpost.com/)
