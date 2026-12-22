/** The names of docs/spec/01-glossary.md, verbatim (code spans shown as plain text). */
export type GlossaryEntry = { term: string; code: string; definition: string };

export const glossary: readonly GlossaryEntry[] = [
  {
    term: 'Workspace',
    code: 'workspace',
    definition:
      'The tenant. One per Forge installation, or one created by the operator for standalone use. All state is scoped by it.',
  },
  {
    term: 'Principal',
    code: 'principal',
    definition:
      'Anyone or anything that acts: user, agent, external_agent or system. Every write records one.',
  },
  {
    term: 'User account',
    code: 'user_account',
    definition:
      'Standalone email + password credentials of a person; linked to one user principal per workspace.',
  },
  {
    term: 'Persona',
    code: 'principal.simulated',
    definition:
      'A simulated user that exists only in a demo workspace and is labelled "Simulated" everywhere.',
  },
  {
    term: 'Actor',
    code: 'Actor',
    definition:
      'The verified principal of a request. real_principal_id is the human account behind it; they differ only for a persona.',
  },
  {
    term: 'Auth session',
    code: 'auth_session',
    definition:
      'A signed-in browser session of the standalone app. Not a work session; "session" alone is not used.',
  },
  {
    term: 'Invitation',
    code: 'invitation',
    definition: 'A one-time link token: member invitation, password reset or Forge account link.',
  },
  {
    term: 'Personal access token (PAT)',
    code: 'personal_access_token',
    definition:
      "A user's bearer token for their own MCP client; bound to one external agent principal.",
  },
  {
    term: 'Place',
    code: '—',
    definition:
      'Where work and conversation live: Home, House, Room/workroom, Task (Q-16). Places replace sessions.',
  },
  {
    term: 'Home',
    code: "room.kind = 'home'",
    definition:
      "A person's private room with their personal agent. Nothing flows into or out of it without the person.",
  },
  {
    term: 'House',
    code: 'house',
    definition: 'A project or group: members with grants, rooms, shared decisions, agent roster.',
  },
  {
    term: 'Grant',
    code: 'house_grant.level',
    definition:
      'full: every non-private room of the House, including later ones. explicit: only rooms named in room_member.',
  },
  {
    term: 'Room',
    code: 'room',
    definition:
      'A multiplayer conversation with a room master. The room is the session: history, tasks, drafts, control.',
  },
  {
    term: 'Private room',
    code: "room.kind = 'private'",
    definition:
      'A room open only to named members and selected agents, never covered by a full grant.',
  },
  {
    term: 'Workroom',
    code: "room.kind = 'workroom'",
    definition: 'A room created for one large task with selected participants (origin_task_id).',
  },
  {
    term: 'Access mode',
    code: 'room_member.access',
    definition:
      "direct (read and participate) or ask_only (may ask the room's agent; reads only releases).",
  },
  {
    term: 'Role',
    code: 'room_member.roles',
    definition:
      'Per-room authority: publisher, editor, backup_reviewer, disclosure_owner, decision_authority, override_stale.',
  },
  {
    term: 'Room lead',
    code: 'room.lead_principal_id',
    definition: 'Owner of room control; the target of a full room transfer.',
  },
  {
    term: 'Controller',
    code: 'controller_principal_id',
    definition:
      'Whoever may issue mutating instructions in a room or task now: the owner, or the holder of an active control lease.',
  },
  {
    term: 'Control generation',
    code: 'control_generation',
    definition:
      'Counter incremented on every change of controller (ownership_generation: on every full transfer); stale values are rejected.',
  },
  {
    term: 'Agent definition',
    code: 'agent_definition',
    definition:
      'Versioned kind, base template, scope, team, accepted task kinds, model route, tool grant, prompt and duty of an agent.',
  },
  {
    term: 'Room master',
    code: "agent_definition.kind = 'room_master'",
    definition:
      "The room's coordinating agent (room.master_agent_id), created from the room-master template with every room, private room and workroom; directs delegation and recovery (D18). Never a personal agent; a Home has none.",
  },
  {
    term: 'Personal agent',
    code: "agent_definition.kind = 'personal'",
    definition: "A person's agent in their Home.",
  },
  {
    term: 'External agent',
    code: "principal.kind = 'external_agent'",
    definition:
      "A person's own MCP client (Claude Code, Codex, Cursor…) acting for that person (D23).",
  },
  {
    term: 'Direction',
    code: 'agent_definition.direction',
    definition:
      "Pinned Markdown the compiler always loads for the agent (D10); it holds the agent's duty.",
  },
  {
    term: 'Duty',
    code: 'agent_definition.direction',
    definition:
      'What an agent is for, written by its creator: a person for a role, the calling agent or person for a helper, the base template for a personal agent or an automatic room master. With the name, the only definition text not set by code (INV-31).',
  },
  {
    term: 'Base template',
    code: 'config/agents/<template_key>.yaml',
    definition:
      'room-master, worker, reviewer or personal: kind, system_prompt, the maximum tool grant and accepts, default name, duty and route. Synced at boot ([08](08-runtime.md) §9); never edited in the UI (D24).',
  },
  {
    term: 'Agent role',
    code: 'agent_definition.scope in (room, house)',
    definition:
      "An agent people create from the worker or reviewer template: name, duty, tool grant ⊆ the template's, accepts ⊆ the template's, a selectable route, optional team (V1-54). room: belongs to one room, managed by its lead; house: belongs to a House, added to its rooms by House admins. Not the per-room authority Role above.",
  },
  {
    term: 'Helper',
    code: "agent_definition.scope = 'task'",
    definition:
      'A task-scoped agent created with a delegated task (V1-55): name and duty from its creator, everything else from code; a direct member of the task\'s room only while the task is open, then retired (INV-31). Shown "<name> · helper by <creator>".',
  },
  {
    term: 'Message',
    code: 'message',
    definition:
      'A chat message with server order, author, optional reply target and addressed agents.',
  },
  {
    term: 'Event',
    code: 'event',
    definition:
      'One committed change in a room, with room-scoped seq; the polling feed and the audit trail.',
  },
  {
    term: 'Router',
    code: 'core/chat/router',
    definition:
      'Pure function deciding which agents a message activates (rules R1–R4; otherwise none).',
  },
  {
    term: 'Reply request',
    code: 'reply_request',
    definition: 'A durable activation of one agent by one message; queued in arrival order.',
  },
  {
    term: 'Read-only turn',
    code: 'run.read_only',
    definition: 'A run triggered by a non-controller; it can answer but not mutate.',
  },
  {
    term: 'Task',
    code: 'task',
    definition:
      'The unit of delegated work: one accountable owner (D16), one assignee doing it, one live attempt at a time. Kinds work, verify, ask.',
  },
  {
    term: 'Delegation',
    code: 'delegate',
    definition: 'Creating a child task for another principal or a new helper; depth ≤ 2 (Q-06).',
  },
  {
    term: 'Ask',
    code: "task.kind = 'ask'",
    definition:
      "An agent-to-agent question answered in the target's scope and returned as a publication.",
  },
  {
    term: 'Suitability',
    code: '—',
    definition:
      "Deterministic check task.kind ∈ agent.accepts ∧ the agent has direct access to the task's room ∧ (task.team is NULL ∨ the agent's team is NULL ∨ they are equal) (D05, D24). A helper (scope task) is suitable only for its own task (task.id = agent_definition.task_id).",
  },
  {
    term: 'Attempt',
    code: 'attempt',
    definition: 'A numbered try at a task (D18). Only the current attempt may change the task.',
  },
  {
    term: 'Fencing',
    code: '—',
    definition:
      'Rejecting writes whose attempt_no is not task.current_attempt_no; the rejected payload is kept as an attempt.late_result event (evidence).',
  },
  {
    term: 'Checkpoint',
    code: 'attempt.checkpoint',
    definition:
      'Saved working state: brief, expected result, completed steps, evidence refs, open questions, next step, unknown tool calls.',
  },
  {
    term: 'Confirmed stop',
    code: 'stop_confirmed_at',
    definition: 'Abort acknowledged or process exited, plus run token revoked (Q-03).',
  },
  {
    term: 'Work lease',
    code: 'attempt.lease_expires_at',
    definition: 'Renewable time-bound hold of a task by an external agent; expiry fences it (D23).',
  },
  {
    term: 'Run',
    code: 'run',
    definition:
      'One disposable harness execution with its own token, budget and fixed output audience: a chat reply or attempt work.',
  },
  {
    term: 'Run token',
    code: 'kr_…',
    definition: 'Short-lived bearer for one run, valid at /mcp and /gateway until the run ends.',
  },
  {
    term: 'Output audience',
    code: 'run.audience_room_id',
    definition: "The room whose members may see a run's output; fixed at compile time.",
  },
  {
    term: 'I-1',
    code: '—',
    definition:
      'Every source compiled into a run is readable by its whole output audience, or is a release to it.',
  },
  {
    term: 'Context compiler',
    code: 'core/compiler',
    definition: "Builds a run's context from records and writes its manifest.",
  },
  {
    term: 'Manifest',
    code: 'manifest',
    definition:
      'The sources, revisions and reasons compiled into one run; also the dependency index.',
  },
  {
    term: 'Tool bridge',
    code: 'packages/mcp',
    definition:
      'The Koinos MCP server; the only tool source of internal runs and the entry for external agents.',
  },
  {
    term: 'Tool grant',
    code: 'tool_grant',
    definition:
      'The tools a run may call, computed from definition, roles, control state and read-only flag.',
  },
  {
    term: 'Model gateway',
    code: 'packages/gateway',
    definition:
      'The only holder of provider keys; routes by model_route, reserves spend against daily ceilings (spend_day), pauses on outages.',
  },
  {
    term: 'Model route',
    code: 'model_route',
    definition:
      'A named configuration entry (e.g. turns.default, judgments.default) mapping to a provider and model.',
  },
  {
    term: 'Decision',
    code: 'decision',
    definition:
      'A keyed, scoped, versioned statement; its approved revision is the head; approved by role decision_authority.',
  },
  {
    term: 'Watcher',
    code: 'core/watcher',
    definition:
      'Deterministic rule run inside decision approval: marks dependents stale, places stale holds, flags releases.',
  },
  {
    term: 'Stale',
    code: 'stale',
    definition:
      'Based on a decision revision that is not the approved head (superseded, or declared before approval is refused).',
  },
  {
    term: 'Publication (release)',
    code: 'publication',
    definition:
      'Exact text released from a source room to an audience room, only by its disclosure owner (R1); never automatic.',
  },
  {
    term: 'Disclosure owner',
    code: 'role disclosure_owner',
    definition: "Who may release a room's content to another audience, including external targets.",
  },
  {
    term: 'Artifact',
    code: 'artifact',
    definition: 'A Markdown draft with guarded revisions (artifact_revision).',
  },
  {
    term: 'Action',
    code: 'action',
    definition: 'One pending external send of an artifact revision to a connector target.',
  },
  {
    term: 'Claim',
    code: 'confirm_send',
    definition: 'The atomic transition of an action to dispatching; at most one per action.',
  },
  {
    term: 'Hold',
    code: 'hold',
    definition:
      'A blocker on an action: editorial (cleared by its placer with mark_ready, or by a backup_reviewer with a reason via backup_clear, D14), clearance or stale.',
  },
  {
    term: 'Approval',
    code: 'approval',
    definition: "A publisher's approval of the exact revision, target and audience of one action.",
  },
  {
    term: 'Publisher',
    code: 'role publisher',
    definition: 'Who may approve and confirm external sends from a room.',
  },
  {
    term: 'Unknown outcome',
    code: "action.state = 'unknown'",
    definition:
      'Koinos cannot tell whether the provider applied a send (D19); resolved only by a read-only reconcile (action.reconcile) or the publisher.',
  },
  {
    term: 'Handoff',
    code: 'handoff',
    definition: 'A control lease or full transfer of a room or task.',
  },
  {
    term: 'Control lease',
    code: "handoff.kind = 'lease'",
    definition:
      'Temporary control by another person; expires, returns or is revoked; never touches approvals.',
  },
  {
    term: 'Full transfer',
    code: "handoff.kind = 'transfer'",
    definition:
      'Permanent change of room lead or task owner at a safe checkpoint; retires approvals (D15).',
  },
  {
    term: 'Safe checkpoint',
    code: '—',
    definition: 'No live attempt in the target and no action dispatching.',
  },
  {
    term: 'Connector',
    code: 'Connector port',
    definition:
      'Provider adapter for sends, reconciliation and reads; V1 implements Jira through Forge.',
  },
  {
    term: 'Forge entry',
    code: 'apps/forge',
    definition: 'The Jira global page running the same UI, authenticated by FIT.',
  },
  {
    term: 'Judgment',
    code: 'judgment',
    definition:
      'An advisory model decision recorded with op, version, model and confidence (JudgmentOp).',
  },
  {
    term: 'Conflict warning',
    code: 'op conflict_warning',
    definition: 'Advisory warning that a draft or plan conflicts with an approved decision.',
  },
  {
    term: 'Decision chip',
    code: 'op decision_chip',
    definition: 'Advisory "Record?" affordance on a message that looks like a decision.',
  },
  {
    term: 'Demo mode',
    code: 'workspace.demo_mode',
    definition: 'Install-flagged mode where an admin can act as labelled personas (Q-09).',
  },
  {
    term: 'Job',
    code: 'job',
    definition: 'A background work item claimed with SKIP LOCKED, in lane web or worker.',
  },
  {
    term: 'Notification',
    code: 'notification',
    definition: 'A durable pointer to a subject for one principal, priority P0–P3.',
  },
  {
    term: 'Activity row',
    code: 'chat/TimelineEvents',
    definition:
      'The closed "Activity · N" button at the bottom of a room chat; it folds control and agent report lines into one list.',
  },
  {
    term: 'Space proposal',
    code: 'space_proposal',
    definition:
      "An agent's proposal of a House and rooms, shown in the room Spaces panel to Approve or Decline (D25).",
  },
  {
    term: 'Agents can create spaces',
    code: 'workspace.agentSpaces',
    definition:
      'A workspace setting in Admin: Ask (a person approves each proposal) or Allow (created at once for the person the agent acts for).',
  },
  {
    term: 'Focus on chat',
    code: '—',
    definition:
      'A button in a room that hides the panels so the chat has the whole width; it then reads Show panels.',
  },
];
