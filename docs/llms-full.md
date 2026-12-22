# Koinos: full documentation for LLMs

Koinos is a multiplayer workspace where people and AI agents work together in shared rooms. Agents propose; people approve. Nothing is posted to Jira until a person with the Publisher role approves the exact text. Koinos works without Jira. Web: https://koinos.xznon.online. MCP endpoint: https://koinos.xznon.online/mcp. Support: https://github.com/XZNON/koinos/issues. Human guide: docs/guide/README.md. Judge setup: docs/JUDGES.md.

Format per feature: What, How (exact UI names), API or tool names, Limits.

## Concepts

- Workspace: one tenant. One per Jira install, named after the site host. First real person to open Koinos in a Jira install is admin; later people get an account and Home and are not admin.
- Principal kinds: user, agent, external_agent, system. Persona: a simulated user in a demo workspace, labelled Simulated.
- Home: a person's private room with their personal agent. Never shared. No helpers in Home.
- House: project or group. Members hold a grant: full (all non-private rooms, including later ones) or explicit (only rooms they are named in). House admin flag manages grants and House agents.
- Room kinds: room (shared), private room (named members and agents only; a full grant never covers it), workroom (for one large task).
- Room master: one agent per room, made with the room, coordinates, delegates, stop and restart attempts. Cannot be retired.
- Room member access: direct (read and take part) or ask_only (may ask the room's agent; reads only releases).
- Room roles: publisher, editor, backup_reviewer, disclosure_owner, decision_authority, override_stale. Start empty; the room lead sets them (Members tab, Edit roles).
- A room you cannot read looks the same as a missing one: "Not found or no access".
- Controller: the owner or the holder of an active control lease; only the controller issues mutating instructions. Others get read-only agent answers.

## Screens

- Sign in /login; accept invite /invite#token; reset /reset#token; link account /link#code (standalone only).
- Home /home, Inbox /inbox, House /houses/:id, Room /rooms/:id?panel=tasks|drafts|decisions|releases|members|audit|spaces, Task /tasks/:id, Draft /rooms/:roomId/artifacts/:id, Handoff offer /handoffs/:id, Settings /settings, Admin /admin?tab=people|houses|ops|demo, Help /help.
- Left nav: Home, Inbox, Houses with rooms, Help, Settings, Admin (admins). Header: workspace switcher, Demo workspace badge, persona switcher, theme, Jump to (Ctrl+K), inbox bell with P0 count.
- Focus mode: toggle "Focus on chat" / "Show panels" at the top right of the chat hides the side panel.
- Polling: room feed 2 s (15 s hidden), notifications 10 s. No sockets.

## Chat and agents

- What: room chat in server order with reply threads. Agents answer only when addressed.
- How: @mention (type @, Up/Down, Enter/Tab), reply to an agent message, or the agent picker. Max 3 agents per message. Enter sends; Shift+Enter newline. Unaddressed messages activate no agent. Agent messages never activate agents. In Home the personal agent answers.
- Reply chips: Queued · #n, Answering…, Answered, Declined, Failed · Retry, Cancelled, "Agent unavailable, retrying", "Paused · daily limit · resumes tomorrow", "Paused: model access off". Cancel while queued; Stop while running.
- Why?: lists sources used (that you may read) and "N sources not shown".
- Read-only: non-controllers get "Read-only" answers.
- Activity row: closed row "Activity · N" at the bottom of chat folding system lines; open state remembered per room per browser session.
- Message actions: Record decision; "Record?" chip on messages that look like decisions (advisory).
- Agent roles: Members tab, Add agent (room lead) or House screen, Add agent (House admin). Fields: Template (Worker takes work, Reviewer takes verify), Name, "What is this agent for?" (duty), Advanced: Tools, Accepts, Model route, Team (optional). Only narrowing from the template. Edit makes a new version; started runs keep the old one. Retire removes it from all rooms; refused while it is the assignee of an open task.
- Helper: created with a task via Assignee "New helper…" (Helper name, "What should this helper do?"). Joins the task room only while the task is open, then retired. Shown "<name> · helper by <creator>". No extra authority. Max 3 open helper tasks per parent. Not in Home. Cannot be addressed.
- Labels: Agent; External ("<agent> for <person>"); Simulated; personal agent "<person>'s agent".
- Tools (agent form labels): get=Read, reply=Reply in chat, save_draft=Save drafts, propose_decision=Propose decisions, propose_space=Propose spaces, delegate=Delegate tasks, ask=Ask another room, request_input=Ask a person for input, checkpoint=Save progress, report=Report the result, propose_send=Propose a send, direct_task=Direct tasks (room master only).
- Limits: read-only runs have only get and reply; Home runs write only to Home.

## Tasks

- What: delegated work: one owner, one assignee, expected result, numbered attempts. Kinds: work, verify, ask. Statuses: offered, active, waiting, recovering, review, done, cancelled, failed, unassigned.
- How: Tasks tab, New task: Title, Kind (Work or Verify), Brief, Expected result, Assignee (person, agent, Nobody yet, New helper…), Create task. Only the controller creates tasks.
- Assignment check by code: agent accepts the kind; agent is a direct room member; teams match when both set. Else "Queued for <owner/lead>: <reason>".
- Person assignee: Accept, Decline, Report result (Summary, Outcome Pass/Fail/No verdict).
- Waiting: input ("Waiting for <person>: <question>", a reply wakes the task) or dependency (Add dependency; cycles rejected).
- Review: reviewer uses Accept result or Request revision. Owner: Cancel task, Mark failed.
- Attempts: Stop (Stopping… then Stopped (confirmed); else "Stop not confirmed · restart blocked"). One automatic restart from checkpoint after failure, then "Needs your direction": Restart, Reassign, Mark failed. Late results from older attempts: "Late result from attempt n · evidence only". Only the current attempt changes the task.
- Delegation: tool delegate; depth ≤ 2; child authority ⊆ parent and ⊆ assignee template. Ask: tool ask; answer returns only as a release; ≤ 3 asks per task; one open ask per pair; then escalation.
- Jira link: Link Jira issue (Jira issue key, e.g. CKO-1); in Jira shows summary and status under the viewer's own access; standalone shows key and Open in Jira. Unlink Jira issue.
- Stale badge: "Based on <key> vN · current vM".
- External attempt: "Claimed by <agent> for <person> · lease ends in mm:ss"; "Lease expired · attempt fenced".

## Drafts and sending

- What: Markdown drafts with numbered revisions. Send card per send to Jira.
- How: Drafts tab, New draft (Draft title, Draft text, Create draft). Draft page: Draft (Markdown), Save revision (names its base revision; a stale base is rejected with head_moved). Jira issue + Propose send. Only the controller edits.
- Send card shows target issue, audience "Everyone who can see <key>", revision, holds, approval, only your buttons: Approve (Publisher, real person), Confirm send (Jira) / Confirm in Jira (standalone), Cancel send, Check again / Check in Jira, Send again.
- Approval binds exact revision, target and audience. Retired by: new revision, hold, grant revoked, full transfer, pre-send failure. History shows "Approval retired · <reason>". No publisher: "Needs a publisher".
- Result states: Sending…, Posted · open in Jira, Failed · <reason> (Propose again), Not sent · approve again.
- Holds: editorial (Place hold + Reason; placer clears with Mark ready; Backup reviewer clears with Clear as backup… and reason), clearance ("Guest clearance needed from <source room>"; disclosure owner: Grant clearance), stale ("Stale: based on <key> vN, current vM"; Override stale role: Override… with reason; self-clears when a revision is saved on the current version). Approve is disabled while any hold is active.
- Unknown outcome: red P0 bar for the publisher on every screen; Check again, Open <key> in Jira, Send again… (tick "I understand this may post a second comment"; needs fresh approval and confirm). Never resent automatically. Others see "Checking delivery".
- Tool: propose_send (agents propose, never approve or confirm).
- Limits: one operation, a Jira comment visible to everyone who can see the issue. Personas cannot approve or send. Needs a Jira install.

## Decisions and releases

- Decision: keyed, versioned, scoped (room or House). Record decision (Decision key, Decision value, Why, Propose decision) on the Decisions tab or a message; tool propose_decision. Decision authority role: Approve or Reject; author: Withdraw. Approval is checked against the current head.
- On new approved version: dependent drafts and tasks become Stale; pending sends get a stale hold; owners notified; released answers show "Source updated · re-release pending".
- Release: exact text moved from a source room to an audience room. Ask answers wait as pending releases in the source room's Releases tab; the Disclosure owner chooses Release or Reject (Withdraw takes back). Shown as "Released from <source room> by <disclosure owner>". Nothing releases automatically. Ask-only direct reads are denied without revealing anything.
- Advisory: conflict warning "May conflict with <decision key> vN" and "Record?" chip. Labelled Advisory; never change state; only in rooms with judgments enabled.

## Control, handoffs, inbox

- Control bar states: "You lead · Offer control…", "You have control until hh:mm · Return", "<person> has control until hh:mm · Take back", "<person> is in control".
- Lease: Offer control… → To → recipient accepts on the Handoff offer screen; Return, Take back, or expiry. Never touches approvals.
- Transfer: Offer transfer; permanent change of room lead or task owner at a safe checkpoint (no live attempt, no dispatching send); "Cancel running work"; afterwards all pending sends need fresh approval.
- Inbox priorities P0 (pinned, unknown send), P1, P2, P3; ordered by priority then time; shows subject kind and room name only; opening re-checks access. Bell shows unread and red P0 counts.

## Agent spaces

- Tool propose_space: house_name (new House) or current House; 1 to 8 rooms (name, purpose ≤ 200, members ≤ 20, lead, agents ≤ 3); shared rooms and workrooms only; every name must resolve to one principal.
- Workspace setting Admin → Houses → "Agents can create spaces": Ask (default; person approves in room Spaces tab) or Allow (created at once for the person the agent acts for, if they may; else waits).
- Spaces tab: card "Proposed by <agent> (Agent) for <person>", state, rooms; Approve / Decline; then "Open <room>" links. New rooms show "Set up by <agent> (Agent)".

## External agents (MCP)

- Settings → Connect your own agent → Token name, Agent name, Create token. Token `kp_…` shown once, with a `claude mcp add --transport http koinos https://koinos.xznon.online/mcp --header "Authorization: Bearer <token>"` line and a `.mcp.json` block. Revoke under Your tokens.
- Transport: Streamable HTTP `POST /mcp`, `Authorization: Bearer kp_…`. 30-day expiry; 120 calls/min; inputs ≤ 64 KB; bodies ≤ 20 000 chars. Mutating tools need `command_key` (8 to 100 chars, fresh uuid per effect) and room/task tools need `control_generation`.
- PAT tools: get (refs rooms, tasks:mine, inbox, room:<id>, room:<id>/messages, room:<id>/tasks, message:<id>, thread:<id>, task:<id>, artifact:<id>[@rev], decision:<id>, publication:<id>), reply, save_draft, propose_decision, propose_space, delegate, ask, request_input, checkpoint, report, propose_send, claim_task, renew_lease, release_task.
- Work flow: claim_task {task_id} → attempt_no, lease_expires_at (+10 min), brief, checkpoint → renew_lease and checkpoint with task_id+attempt_no → report or release_task. Lease lapse fences the attempt; late reports are kept as evidence only.
- Errors (isError): not_found, forbidden, conflict, stale_generation, head_moved, limit_exceeded, fenced, validation_failed, idempotency_mismatch, rate_limited.
- Cannot: approve, confirm or send; assign roles; act as someone else; receive pushed tasks.

## Admin, Settings, demo

- Admin (admins only): People (list; Invite by email → one-time link shown once, not emailed; Create reset link; Invitations with Revoke), Houses (Agents can create spaces; House name + Create House; Grants: Person, Level Full/Explicit, House admin, Set grant), Ops (spend vs ceiling, queues, runs failed 24 h, paused runs, model access off), Demo.
- Jira: to add a teammate, they open Koinos once from Jira; then Admin → Houses → Grants → Person → Set grant.
- Settings: Appearance (System/Light/Dark); "Use Koinos outside Jira" (Create a code; 8 characters, 10 minutes, once; links a standalone account to the Jira identity); Connect your own agent.
- Demo mode (only where the operator allows it and the workspace has no Houses): Admin → Demo → Jira issue key → Review setup → Set up demo (irreversible). Seeds House Checkout with rooms Frontend, Backend (private), QA, agents, simulated Ben and Casey. Persona switcher in header; amber bar "Acting as Ben (Simulated)…"; sending to Jira off while acting as a persona; "Drop the next Jira reply" makes the next send end unknown.

## Models and budgets

- Agent turns: SubQ Savant 1.5 (route turns.default). Alternative: Claude Haiku 5.5 via OpenRouter (turns.alt, selectable in the agent form). Judgments: SubQ Snap 1.3 (judgments.default), fallback Haiku 5.5 via OpenRouter. No model runs locally.
- Context ≤ about 32 000 tokens. Defaults: 0.50 USD and 600 s per run; 5 USD per workspace and 25 USD per install per day; operator kill switch. Provider outage pauses runs and retries.

## Safety rules

- Actor comes from verified identity; models never assign roles; child work gets at most the granted authority.
- I-1: every source in a run's context is readable by every member of the output audience, or is a release covering that audience. Audience fixed at compile time.
- Models propose; code checks structure, authority and effects; judgments are advisory.
- Approvals bind exact revision, target and audience; full transfer retires all pending approvals.
- Unknown send outcome: tell the user, offer retry, never resend automatically.
- One worker per task; numbered fenced attempts; late results are evidence.
- Agent content is labelled Agent; External and Simulated labels exist. No invented data.
- Inaccessible equals missing.
