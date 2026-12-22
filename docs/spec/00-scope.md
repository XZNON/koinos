# 00 · V1 scope

V1 is a functional product: the whole MVP tier plus the Should items, no cut lines (Q-01). Every capability below ships. Decision IDs are from [DECISIONS.md](../../research/DECISIONS.md); ADR IDs (N…, A…, R…, DC-…) from [07 §4](../../research/architecture/07-REVIEW-ADRS-AND-DECISIONS.md#4-adr-register).

## Capabilities

### Identity and places
- **V1-01** Standalone sign-in and sign-out with email and password; sessions in PostgreSQL. (D22)
- **V1-02** Invitations: a workspace or House admin creates a one-time link carrying a House grant (`full` or `explicit`) and room access; accepting creates the account, principal and Home. Admin-generated password reset links. (D22, Q-16)
- **V1-03** Forge entry: a Jira global page running the same UI, calling `web` as Forge Remote with FIT; the first invocation of an installation creates its workspace; Atlassian users map to principals. (D21, D22, A04, R4)
- **V1-04** Account link: a standalone account and a Forge principal of the same person are joined by a one-time link code. (D22)
- **V1-05** Home for every person with their personal agent; a Home thread may reference a room; Home runs write only to the Home. (Q-16, N12)
- **V1-06** Houses with members holding `full` or `explicit` grants; a full grant covers non-private rooms created later; private rooms always need explicit membership. (Q-16, N12, D01)
- **V1-07** Create shared rooms, private rooms with named members and selected agents, and workrooms for a task. (D02, D11, Q-16)
- **V1-08** Room access modes `direct` and `ask_only`, and room roles (publisher, editor, backup reviewer, disclosure owner, decision authority, override stale), managed by the room lead. (D02, D14, P09)

### Rooms and chat
- **V1-09** Room chat with server order, author, reply threads, presence and a polling feed checked against membership on every poll. (D11, D13, DC-4)
- **V1-10** Address agents by @mention, reply or composer selection (≤ 3 per message); unaddressed messages in shared rooms activate no agent. (Q-05, N1)
- **V1-11** Reply requests per agent in arrival order with visible status; each answer attaches to its originating message; independent questions proceed while one waits. (D13, ROOM-CHAT working agreement)
- **V1-12** Inbox of durable notifications with priorities P0–P3; P0 pinned. (N11, D19)
- **V1-13** Provenance: "Why does the agent know this?" lists the run's manifest sources the viewer may see. (D08, UC-56)
- **V1-14** Audit trail: the room's event history with actor and real principal. (UC-83)

### Agents and runs
- **V1-15** Agent definitions (room master, specialist, personal) created from base templates in YAML (`room-master`, `worker`, `reviewer`, `personal`), versioned; each run pins one version; pinned duty per agent. Creating a room, private room or workroom creates its room master from `room-master`; personal agents stay automatic. (D07, D10, D16, D24)
- **V1-16** Agent turns: a fresh OpenCode session per run, unmodified, with the Koinos MCP bridge as its only tool source and a per-run token. (Q-04, D07, N5)
- **V1-17** Context compiler: direction, current decision heads, task brief and checkpoint, room history and released answers; a manifest per run; I-1 enforced at compilation. (D08, D10, N6)
- **V1-18** Read-only turns for people who do not hold control. (N7, D03)
- **V1-19** Model gateway: OpenAI-compatible proxy, routes by configuration (SubQ Savant 1.4 for turns, Snap 1.2 for judgments, OpenRouter second provider), per-run budget, daily ceilings per workspace and installation, kill switch, provider outage pauses runs. (D20, Q-10, N4)
- **V1-20** Stop an agent: stop recorded first, abort plus token revocation is the confirmed stop. (Q-03, D18)
- **V1-54** Agent roles made by people (S15): a room lead adds agents to the room, and a House admin adds House agents to rooms of the House, from the `worker` or `reviewer` template, with a name, a duty, a tool grant and accepted task kinds within the template's, a selectable model route and an optional team; an edit makes a new version; a role can be retired. (D24, D05, D10, DN-6)
- **V1-55** Helpers (S16): `delegate`, or a person creating a task, names a new task-scoped helper `{name, duty}` instead of an existing assignee; code sets everything else; the helper is a member of the task's room only while the task is open; ≤ 3 open helper tasks per parent task or reply request. (D24, D12, D17, Q-06)
- **V1-56** Agents propose Houses and rooms (`propose_space`) under the workspace setting Agents can create spaces (`ask` default, `allow`); a person with DN-6 authority approves or declines in the room's `spaces` panel. (D25, DN-6, D24)

### Tasks, delegation and recovery
- **V1-21** Native tasks with accountable owner, assignee, expected result, completion criteria, dependencies and status on a room task board; a person assignee reports the result directly. (D06, D16)
- **V1-22** Assignment with deterministic suitability (the task kind is accepted, the agent has `direct` access to the task's room, the teams match when both name one); an unsuitable assignment is queued for the owner or lead. (D05, D16, D24)
- **V1-23** Delegation human → agent and agent → agent through `delegate`, to an existing agent or a new helper (V1-55); depth ≤ 2; child authority ⊆ parent and ⊆ the assignee's base template. (D05, D12, Q-06, D24)
- **V1-24** QA delegation: the room master delegates a `verify` task to a QA agent and receives its finding in the requesting room. (Should, Q-01, D16)
- **V1-25** Ask: an agent asks another agent; the answer returns as a release; ≤ 3 asks per task, one open ask per pair, then escalation. (D02, Q-06)
- **V1-26** Ask-only denial: a direct read of an ask-only room's content is denied without revealing it. (Should, Q-01, D02)
- **V1-27** Waiting for input or a dependency; the waited-on reply wakes the same task. (D16, N1 R3)
- **V1-28** Review and sign-off by a named reviewer, person or agent within its remit; failing findings complete as work. (D16, D17)
- **V1-29** Recovery: numbered attempts, checkpoints, fencing, restart once after confirmed stop then escalate; late results kept as evidence. (D18, Q-03, Q-12)
- **V1-30** Link a task to a Jira issue and show its current summary and status read under the user's authority. (D06, P06)

### Sessions, lease and transfer
- **V1-31** Control lease on a room or task: offer, accept, return, revoke, expire; control generation guards. (D03, N12, N7)
- **V1-32** Full transfer of room lead or task ownership to a recipient who never participated, at a safe checkpoint, with history and pending work visible within their access. (D03, D15, N12)

### Decisions, watcher and holds
- **V1-33** Decision capture: "Record decision" on a message or `propose_decision` from a run; the decision authority approves against the expected head. (N3, D08)
- **V1-34** Dependency watcher inside the approval transaction: marks dependents stale, holds pending sends, notifies owners. (D04, Q-08, N2)
- **V1-35** Holds: editorial hold, mark ready, backup clear with reason, stale override with reason. (D14, D04)
- **V1-36** Conflict warnings on drafts and plans against approved decisions, advisory. (Should, Q-08, Q-11, N10)
- **V1-37** Decision chip "Record?" on messages that look like decisions, advisory. (Should, Q-11, N10)

### Release and approvals
- **V1-38** Release R1: the disclosure owner approves the exact answer text for an audience room; nothing is released automatically, and the asking room sees nothing of the answer until it is released. (D02, N6, D17)
- **V1-39** "Source updated · re-release pending" for releases whose source decision was superseded. (Q-02)
- **V1-40** Publisher approval of the exact revision, target and audience; any change retires it. (D14, P09)
- **V1-41** External clearance: content citing a release needs its disclosure owner's clearance before an external send. (D14)

### Artifacts and external actions
- **V1-42** Markdown artifacts with guarded revisions, edited by people and by `save_draft`. (D09)
- **V1-43** Send to Jira: one action, atomic dispatch claim, comment created as the publisher with the action marker property. (A04, D17, D21)
- **V1-44** Unknown delivery: reconcile, P0 pinned alert with duplicate warning, Check again and Send again. (D19)

### Connectors
- **V1-45** Connector contract (send, reconcile, read) with a Jira implementation through Forge; Koinos works without any connector. (D21, R4)

### Bring-your-own agents
- **V1-46** Personal access tokens and the MCP bridge over HTTP; the person's agent joins as an external agent acting for them and sees only what they may see. (D23)
- **V1-47** External agents claim tasks under renewable work leases; expiry fences the attempt and the task can be reassigned. (D23, D18)

### Judgments
- **V1-48** `JudgmentOp` interface with judgment records, provider by route, advisory only, fail-safe. (Q-11, N8, N9)

### Demo mode
- **V1-49** Install-flagged demo mode: an admin switches between labelled personas; only the real account writes to Jira; never available outside a flagged workspace. (Q-09)
- **V1-50** Demo seed: House, rooms, agents, personas, decisions and Jira link for the Codegeist journey. The Frontend, Backend and QA agents are agent roles in the seed data (template, name, team, duty), not YAML templates. (Q-09, Q-16, D24)

### Ops
- **V1-51** One VM, Docker Compose `web`, `worker`, `postgres`, domain and TLS; local development through a tunnel. (Hosting)
- **V1-52** Worker egress locked to `web`. (G7)
- **V1-53** Minimal operations view: spend per day, job queue age, run failures; logs without prompt or message bodies. (N4, UC-94)

## Codegeist demo journey

Seeded House "Checkout" with Frontend, Backend (private) and QA rooms; Asha, Ben, Casey. Judges run it with one account in demo mode, where the judge's real account is Asha and Ben and Casey are personas; the video runs it with three real accounts.

1. Asha opens Koinos from Jira (V1-03) or the standalone app (V1-01) and lands in her Home (V1-05); demo mode labels the persona switcher (V1-49).
2. In the Frontend room Asha creates a task from Jira issue CKO-1 (V1-21, V1-30) and assigns it; an unsuitable agent assignment is queued for the lead (V1-22).
3. Asha and Ben both address the room master; both questions show status and attached answers (V1-10, V1-11).
4. The Frontend agent asks the Backend agent for the retry rule (V1-25); the answer arrives as a release with provenance (V1-38, V1-13); its direct read of Backend content is denied (V1-26).
5. The room master delegates "verify on build 42" to the QA agent and gets a finding back (V1-23, V1-24); the task waits once for the build (V1-27).
6. The agent drafts the Jira comment (V1-42); Ben places an editorial hold (V1-35).
7. Backend approves a new revision of the retry decision (V1-33); the watcher marks the draft stale and holds the send (V1-34); a conflict warning appears on an undeclared plan (V1-36).
8. Casey takes a control lease, steers the agent, saves a revision based on the new decision (the stale hold clears), returns control (V1-31, V1-18).
9. The QA worker is stopped and restarted from its checkpoint; its late result is evidence only (V1-20, V1-29).
10. Ben is away; the backup reviewer clears his hold with a reason (V1-35); the disclosure owner grants clearance (V1-41).
11. Asha approves, then transfers the room to Casey at a safe checkpoint; her approval is retired although nothing changed (V1-40, V1-32).
12. Asha, still publisher, approves again and confirms; the comment appears in Jira as Asha with the marker (V1-43).
13. Replay with a dropped Jira reply: P0 alert, Check again finds the comment (V1-44).
14. Asha's Claude Code joins with her PAT, claims a follow-up task, lets the lease lapse; the task is reassigned (V1-46, V1-47).

## Not in V1

- Agent-forward rooms and any activation of unaddressed messages (Q-05).
- Typed declassifiers (R2, including free/busy; the Q-07 rule applies once built) and owner-approved private drafts leaving a Home (R3).
- Pushing tasks to external agents (A2A) (D23).
- Confluence, Bitbucket, Rovo; inbound Jira sync or webhooks.
- Relevance watcher, digests, memory extraction, duplicate-task suggestions.
- RLS, opaque cursors, generic outbox, policy epochs, bitemporal decisions (Q-13).
- Websockets, Forge Realtime, Yjs co-editing.
- gVisor or microVM isolation; restore generations.
- Editing base templates in the UI; keeping a helper as a permanent agent role; a House role library; agent-proposed persistent roles; an advisory skills-fit judgment on assignments (D24); email delivery of any kind; session forks.
