# 01 · Glossary

Use these names verbatim in code, schemas, UI copy keys and tests. `code` is the identifier; where it is a table, see [04](04-data-model.md).

| Term | `code` | Definition |
| --- | --- | --- |
| Workspace | `workspace` | The tenant. One per Forge installation, or one created by the operator for standalone use. All state is scoped by it. |
| Principal | `principal` | Anyone or anything that acts: `user`, `agent`, `external_agent` or `system`. Every write records one. |
| User account | `user_account` | Standalone email + password credentials of a person; linked to one user principal per workspace. |
| Persona | `principal.simulated` | A simulated user that exists only in a demo workspace and is labelled "Simulated" everywhere. |
| Actor | `Actor` | The verified principal of a request. `real_principal_id` is the human account behind it; they differ only for a persona. |
| Auth session | `auth_session` | A signed-in browser session of the standalone app. Not a work session; "session" alone is not used. |
| Invitation | `invitation` | A one-time link token: member invitation, password reset or Forge account link. |
| Personal access token (PAT) | `personal_access_token` | A user's bearer token for their own MCP client; bound to one external agent principal. |
| Place | — | Where work and conversation live: Home, House, Room/workroom, Task (Q-16). Places replace sessions. |
| Home | `room.kind = 'home'` | A person's private room with their personal agent. Nothing flows into or out of it without the person. |
| House | `house` | A project or group: members with grants, rooms, shared decisions, agent roster. |
| Grant | `house_grant.level` | `full`: every non-private room of the House, including later ones. `explicit`: only rooms named in `room_member`. |
| Room | `room` | A multiplayer conversation with a room master. The room is the session: history, tasks, drafts, control. |
| Private room | `room.kind = 'private'` | A room open only to named members and selected agents, never covered by a full grant. |
| Workroom | `room.kind = 'workroom'` | A room created for one large task with selected participants (`origin_task_id`). |
| Access mode | `room_member.access` | `direct` (read and participate) or `ask_only` (may ask the room's agent; reads only releases). |
| Role | `room_member.roles` | Per-room authority: `publisher`, `editor`, `backup_reviewer`, `disclosure_owner`, `decision_authority`, `override_stale`. |
| Room lead | `room.lead_principal_id` | Owner of room control; the target of a full room transfer. |
| Controller | `controller_principal_id` | Whoever may issue mutating instructions in a room or task now: the owner, or the holder of an active control lease. |
| Control generation | `control_generation` | Counter incremented on every change of controller (`ownership_generation`: on every full transfer); stale values are rejected. |
| Agent definition | `agent_definition` | Versioned kind, base template, scope, team, accepted task kinds, model route, tool grant, prompt and duty of an agent. |
| Space proposal | `space_proposal` | An agent's proposed House and/or rooms; `proposed → approved \| declined`; immutable payload of resolved ids (D25). |
| Agents can create spaces | `workspace.agent_spaces` | `ask` (default) or `allow` (D25). |
| Room master | `agent_definition.kind = 'room_master'` | The room's coordinating agent (`room.master_agent_id`), created from the `room-master` template with every room, private room and workroom; directs delegation and recovery (D18). Never a personal agent; a Home has none. |
| Personal agent | `agent_definition.kind = 'personal'` | A person's agent in their Home. |
| External agent | `principal.kind = 'external_agent'` | A person's own MCP client (Claude Code, Codex, Cursor…) acting for that person (D23). |
| Direction | `agent_definition.direction` | Pinned Markdown the compiler always loads for the agent (D10); it holds the agent's duty. |
| Duty | `agent_definition.direction` | What an agent is for, written by its creator: a person for a role, the calling agent or person for a helper, the base template for a personal agent or an automatic room master. With the name, the only definition text not set by code (INV-31). |
| Base template | `config/agents/<template_key>.yaml` | `room-master`, `worker`, `reviewer` or `personal`: kind, `system_prompt`, the maximum tool grant and `accepts`, default name, duty and route. Synced at boot ([08](08-runtime.md) §9); never edited in the UI (D24). |
| Agent role | `agent_definition.scope` in (`room`, `house`) | An agent people create from the `worker` or `reviewer` template: name, duty, tool grant ⊆ the template's, `accepts` ⊆ the template's, a `selectable` route, optional team (V1-54). `room`: belongs to one room, managed by its lead; `house`: belongs to a House, added to its rooms by House admins. Not the per-room authority Role above. |
| Helper | `agent_definition.scope = 'task'` | A task-scoped agent created with a delegated task (V1-55): name and duty from its creator, everything else from code; a `direct` member of the task's room only while the task is open, then `retired` (INV-31). Shown "<name> · helper by <creator>". |
| Message | `message` | A chat message with server order, author, optional reply target and addressed agents. |
| Event | `event` | One committed change in a room, with room-scoped `seq`; the polling feed and the audit trail. |
| Router | `core/chat/router` | Pure function deciding which agents a message activates (rules R1–R4; otherwise none). |
| Reply request | `reply_request` | A durable activation of one agent by one message; queued in arrival order. |
| Read-only turn | `run.read_only` | A run triggered by a non-controller; it can answer but not mutate. |
| Task | `task` | The unit of delegated work: one accountable `owner` (D16), one `assignee` doing it, one live attempt at a time. Kinds `work`, `verify`, `ask`. |
| Delegation | `delegate` | Creating a child task for another principal or a new helper; depth ≤ 2 (Q-06). |
| Ask | `task.kind = 'ask'` | An agent-to-agent question answered in the target's scope and returned as a publication. |
| Suitability | — | Deterministic check `task.kind ∈ agent.accepts` ∧ the agent has `direct` access to the task's room ∧ (`task.team` is NULL ∨ the agent's team is NULL ∨ they are equal) (D05, D24). A helper (scope `task`) is suitable only for its own task (`task.id = agent_definition.task_id`). |
| Attempt | `attempt` | A numbered try at a task (D18). Only the current attempt may change the task. |
| Fencing | — | Rejecting writes whose `attempt_no` is not `task.current_attempt_no`; the rejected payload is kept as an `attempt.late_result` event (evidence). |
| Checkpoint | `attempt.checkpoint` | Saved working state: brief, expected result, completed steps, evidence refs, open questions, next step, unknown tool calls. |
| Confirmed stop | `stop_confirmed_at` | Abort acknowledged or process exited, plus run token revoked (Q-03). |
| Work lease | `attempt.lease_expires_at` | Renewable time-bound hold of a task by an external agent; expiry fences it (D23). |
| Run | `run` | One disposable harness execution with its own token, budget and fixed output audience: a chat reply or attempt work. |
| Run token | `kr_…` | Short-lived bearer for one run, valid at `/mcp` and `/gateway` until the run ends. |
| Output audience | `run.audience_room_id` | The room whose members may see a run's output; fixed at compile time. |
| I-1 | — | Every source compiled into a run is readable by its whole output audience, or is a release to it. |
| Context compiler | `core/compiler` | Builds a run's context from records and writes its manifest. |
| Manifest | `manifest` | The sources, revisions and reasons compiled into one run; also the dependency index. |
| Tool bridge | `packages/mcp` | The Koinos MCP server; the only tool source of internal runs and the entry for external agents. |
| Tool grant | `tool_grant` | The tools a run may call, computed from definition, roles, control state and read-only flag. |
| Model gateway | `packages/gateway` | The only holder of provider keys; routes by `model_route`, reserves spend against daily ceilings (`spend_day`), pauses on outages. |
| Model route | `model_route` | A named configuration entry (e.g. `turns.default`, `judgments.default`) mapping to a provider and model. |
| Decision | `decision` | A keyed, scoped, versioned statement; its approved revision is the head; approved by role `decision_authority`. |
| Watcher | `core/watcher` | Deterministic rule run inside decision approval: marks dependents stale, places stale holds, flags releases. |
| Stale | `stale` | Based on a decision revision that is not the approved head (superseded, or declared before approval is refused). |
| Publication (release) | `publication` | Exact text released from a source room to an audience room, only by its disclosure owner (R1); never automatic. |
| Disclosure owner | role `disclosure_owner` | Who may release a room's content to another audience, including external targets. |
| Artifact | `artifact` | A Markdown draft with guarded revisions (`artifact_revision`). |
| Action | `action` | One pending external send of an artifact revision to a connector target. |
| Claim | `confirm_send` | The atomic transition of an action to `dispatching`; at most one per action. |
| Hold | `hold` | A blocker on an action: `editorial` (cleared by its placer with `mark_ready`, or by a `backup_reviewer` with a reason via `backup_clear`, D14), `clearance` or `stale`. |
| Approval | `approval` | A publisher's approval of the exact revision, target and audience of one action. |
| Publisher | role `publisher` | Who may approve and confirm external sends from a room. |
| Unknown outcome | `action.state = 'unknown'` | Koinos cannot tell whether the provider applied a send (D19); resolved only by a read-only reconcile (`action.reconcile`) or the publisher. |
| Handoff | `handoff` | A control lease or full transfer of a room or task. |
| Control lease | `handoff.kind = 'lease'` | Temporary control by another person; expires, returns or is revoked; never touches approvals. |
| Full transfer | `handoff.kind = 'transfer'` | Permanent change of room lead or task owner at a safe checkpoint; retires approvals (D15). |
| Safe checkpoint | — | No live attempt in the target and no action `dispatching`. |
| Connector | `Connector` port | Provider adapter for sends, reconciliation and reads; V1 implements Jira through Forge. |
| Forge entry | `apps/forge` | The Jira global page running the same UI, authenticated by FIT. |
| Judgment | `judgment` | An advisory model decision recorded with op, version, model and confidence (`JudgmentOp`). |
| Conflict warning | op `conflict_warning` | Advisory warning that a draft or plan conflicts with an approved decision. |
| Decision chip | op `decision_chip` | Advisory "Record?" affordance on a message that looks like a decision. |
| Demo mode | `workspace.demo_mode` | Install-flagged mode where an admin can act as labelled personas (Q-09). |
| Job | `job` | A background work item claimed with `SKIP LOCKED`, in lane `web` or `worker`. |
| Notification | `notification` | A durable pointer to a subject for one principal, priority P0–P3. |
