# 04 · Data model

PostgreSQL 18. SQL migrations under `packages/db/migrations/` ([02](02-stack.md)). Conventions:

- IDs: `uuid DEFAULT uuidv7()` (PostgreSQL 18 built-in) everywhere. Timestamps `timestamptz`, server clock, UTC. Money: integer micro-USD (`bigint`). Bodies: Markdown `text` in the row (D09).
- Every scoped table carries `workspace_id`. References to `room`, `principal` and `house` are composite `(workspace_id, id)` foreign keys, so no row points across workspaces. Every repository query filters by `workspace_id` (INV-02). No RLS (Q-13). State columns are `text` with `CHECK` lists; transitions are in [05](05-state-machines.md).

## Lock order

Every transaction that locks rows takes them in one order: run, task, room, decision, publication, action, approval. A `run` row comes first (claim, `endRunInTx` and `cancelQueuedRuns` take run, then task, then room); several runs are locked in sorted ID order, several tasks and rooms likewise. A path that already holds a task must not wait for a run (it cannot go back): it locks the runs `FOR UPDATE SKIP LOCKED` (`requestAttemptStop`). A skipped queued run is superseded by its claim, which finds the attempt stopping; a skipped live run (held by an end, a send or a checkpoint) gets its token revoked by the `attempt.revoke_runs` job the stop enqueued in the same transaction, which locks run, then task, and waits. A reply request is locked after its run (`cancelReplyRequestCommand`). `appendEvent` locks the room, so any path that writes an event locks the room before the action. Helpers in `core/sends/locks.ts`: `lockRoom`, `lockActionForWrite` and `lockActionOrThrow` (room, then action; used by claim, holds, outcome, reconcile, send again, cancel and approve). Saves, proposes and holds lock the room, then `decision FOR SHARE`, then `publication FOR SHARE` over the effective cites (clearance placement), then the action. Any path that needs two rooms locks them in sorted ID order (`lockRooms`). `grant_clearance` locks the action's room and the publication's source room that way (the source-room event needs that lock, and release takes it before the publication), then the decisions (`FOR SHARE`), `publication FOR UPDATE`, the action and the hold. `release` and `reject` read the publication unlocked, lock the source and audience rooms in sorted ID order, the cited decisions `FOR SHARE` and the publication `FOR UPDATE`, then re-read every guard; `withdraw` locks both rooms, then the publication. Approving a decision locks the tasks and rooms the watcher will touch, then `decision FOR UPDATE`, re-reads that scope and retries the command if it grew (`ScopeGrew`, at most 5 times, also on `40P01`).

## Identity and access
```sql
-- Tenant. Standalone: created by the operator CLI. Forge: created by the first invocation of an installation.
CREATE TABLE workspace (id uuid PRIMARY KEY DEFAULT uuidv7(), name text NOT NULL, origin text NOT NULL CHECK (origin IN ('standalone','forge')), demo_mode boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (id, demo_mode));
-- Binds one Forge installation (one Jira site) to one workspace. environment_id comes from the FIT (deep links into Jira).
CREATE TABLE forge_installation (installation_id text PRIMARY KEY, workspace_id uuid NOT NULL UNIQUE REFERENCES workspace,
  cloud_id text NOT NULL, site_url text NOT NULL, environment_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz);
-- Standalone credentials of a person; global across workspaces.
CREATE TABLE user_account (id uuid PRIMARY KEY DEFAULT uuidv7(), email text NOT NULL, password_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), disabled_at timestamptz);
CREATE UNIQUE INDEX user_account_email_uq ON user_account (lower(email));
-- Anyone or anything that acts in a workspace. acts_for: the person an external_agent acts for, or a personal agent's owner.
-- A persona (simulated user) can exist only in a demo workspace (demo_guard FK).
CREATE TABLE principal (id uuid PRIMARY KEY DEFAULT uuidv7(), workspace_id uuid NOT NULL REFERENCES workspace,
  kind text NOT NULL CHECK (kind IN ('user','agent','external_agent','system')), display_name text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','removed')),
  is_admin boolean NOT NULL DEFAULT false, simulated boolean NOT NULL DEFAULT false, user_account_id uuid REFERENCES user_account, atlassian_account_id text,
  acts_for_principal_id uuid, demo_guard boolean GENERATED ALWAYS AS (CASE WHEN simulated THEN true END) STORED, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, demo_guard) REFERENCES workspace (id, demo_mode), FOREIGN KEY (workspace_id, acts_for_principal_id) REFERENCES principal (workspace_id, id),
  CHECK (NOT simulated OR (kind = 'user' AND user_account_id IS NULL AND atlassian_account_id IS NULL)), CHECK (kind <> 'external_agent' OR acts_for_principal_id IS NOT NULL));
CREATE UNIQUE INDEX principal_account_uq ON principal (workspace_id, user_account_id) WHERE user_account_id IS NOT NULL;
CREATE UNIQUE INDEX principal_atlassian_uq ON principal (workspace_id, atlassian_account_id) WHERE atlassian_account_id IS NOT NULL;
-- Standalone browser session. acting_principal_id differs from principal_id only for a persona in demo mode.
CREATE TABLE auth_session (token_hash bytea PRIMARY KEY, user_account_id uuid NOT NULL REFERENCES user_account,
  workspace_id uuid NOT NULL, principal_id uuid NOT NULL, acting_principal_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), last_seen_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
  FOREIGN KEY (workspace_id, principal_id) REFERENCES principal (workspace_id, id), FOREIGN KEY (workspace_id, acting_principal_id) REFERENCES principal (workspace_id, id));
-- One-time link tokens: member invitation, password reset, Forge account link (target_principal_id). Only the hash is stored.
-- grants_admin: accepting makes the new principal a workspace admin (set by the operator CLI `invite-admin`).
-- created_by: the inviting principal; CLI-issued invitations use the workspace's `system` principal "Koinos" (created with the workspace).
CREATE TABLE invitation (id uuid PRIMARY KEY DEFAULT uuidv7(), workspace_id uuid NOT NULL REFERENCES workspace,
  kind text NOT NULL CHECK (kind IN ('member','password_reset','account_link')), token_hash bytea NOT NULL UNIQUE,
  created_by uuid NOT NULL, email text, target_principal_id uuid, house_id uuid, house_level text CHECK (house_level IN ('full','explicit')), room_ids uuid[] NOT NULL DEFAULT '{}',
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','accepted','revoked','expired')),
  grants_admin boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL, accepted_by uuid, accepted_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'member') = (target_principal_id IS NULL)), CHECK ((house_id IS NULL) = (house_level IS NULL)), CHECK (NOT grants_admin OR kind = 'member'));
-- Bring-your-own agent token (D23), bound to one external_agent principal acting for its user.
CREATE TABLE personal_access_token (id uuid PRIMARY KEY DEFAULT uuidv7(), workspace_id uuid NOT NULL,
  user_principal_id uuid NOT NULL, agent_principal_id uuid NOT NULL, name text NOT NULL, token_hash bytea NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(), last_used_at timestamptz, expires_at timestamptz NOT NULL, revoked_at timestamptz,
  FOREIGN KEY (workspace_id, user_principal_id) REFERENCES principal (workspace_id, id), FOREIGN KEY (workspace_id, agent_principal_id) REFERENCES principal (workspace_id, id));
-- Idempotency receipt of every mutating command (INV-24). MCP tool calls use command_key 'run:<run_id>:<tool_call_seq>'.
CREATE TABLE command_receipt (principal_id uuid NOT NULL, command_key text NOT NULL, fingerprint bytea NOT NULL,
  result jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (principal_id, command_key));
```

## Places
```sql
-- A project or group (Q-16). Members hold a full or explicit grant.
CREATE TABLE house (id uuid PRIMARY KEY DEFAULT uuidv7(), workspace_id uuid NOT NULL REFERENCES workspace,
  name text NOT NULL, director_agent_id uuid, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (workspace_id, id));
CREATE TABLE house_grant (workspace_id uuid NOT NULL, house_id uuid NOT NULL, principal_id uuid NOT NULL,
  level text NOT NULL CHECK (level IN ('full','explicit')), is_admin boolean NOT NULL DEFAULT false, PRIMARY KEY (house_id, principal_id),
  FOREIGN KEY (workspace_id, house_id) REFERENCES house (workspace_id, id), FOREIGN KEY (workspace_id, principal_id) REFERENCES principal (workspace_id, id));
-- Home, shared room, private room or workroom. The room is the session: history, tasks, drafts and control live here.
CREATE TABLE room (id uuid PRIMARY KEY DEFAULT uuidv7(), workspace_id uuid NOT NULL REFERENCES workspace, house_id uuid,
  kind text NOT NULL CHECK (kind IN ('home','room','private','workroom')), name text NOT NULL,
  owner_principal_id uuid, lead_principal_id uuid, controller_principal_id uuid, master_agent_id uuid,
  control_generation int NOT NULL DEFAULT 0, ownership_generation int NOT NULL DEFAULT 0, origin_task_id uuid,
  last_seq bigint NOT NULL DEFAULT 0, judgments_enabled boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')), created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id), FOREIGN KEY (workspace_id, house_id) REFERENCES house (workspace_id, id),
  CHECK ((kind = 'home') = (house_id IS NULL)), CHECK ((kind = 'home') = (owner_principal_id IS NOT NULL)), CHECK ((kind = 'workroom') = (origin_task_id IS NOT NULL)));
CREATE UNIQUE INDEX room_one_home_uq ON room (owner_principal_id) WHERE kind = 'home';
-- Explicit access and roles. A full-grant House member has 'direct' access to non-private rooms without a row. A personal agent has a row only in its owner's Home; a helper's only row is 'direct' with no roles, in its task's room, deleted when the task ends (INV-31).
CREATE TABLE room_member (workspace_id uuid NOT NULL, room_id uuid NOT NULL, principal_id uuid NOT NULL,
  access text NOT NULL CHECK (access IN ('direct','ask_only')), roles text[] NOT NULL DEFAULT '{}', added_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (room_id, principal_id), FOREIGN KEY (workspace_id, room_id) REFERENCES room (workspace_id, id),
  FOREIGN KEY (workspace_id, principal_id) REFERENCES principal (workspace_id, id),
  CHECK (roles <@ ARRAY['publisher','editor','backup_reviewer','disclosure_owner','decision_authority','override_stale']));
-- Versioned agent definition created from a base template (config/agents, D24); a run pins one row. model_route names a gateway route, never a provider model.
CREATE TABLE agent_definition (id uuid PRIMARY KEY DEFAULT uuidv7(), workspace_id uuid NOT NULL, principal_id uuid NOT NULL,
  version int NOT NULL, kind text NOT NULL CHECK (kind IN ('room_master','specialist','personal')), team text,
  accepts text[] NOT NULL DEFAULT '{}', model_route text NOT NULL, tool_grant text[] NOT NULL, system_prompt text NOT NULL, direction text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'ready' CHECK (status IN ('ready','suspended','retired')), UNIQUE (principal_id, version),
  FOREIGN KEY (workspace_id, principal_id) REFERENCES principal (workspace_id, id));
-- S15 (D24, additive migration). template_key: the base template ('room-master', 'worker', 'reviewer', 'personal'). scope: 'room' (room_id: the room
-- whose lead manages it; a personal agent's Home; a room master's room), 'house' (house_id: its admins add it to rooms of that House) or 'task'
-- (task_id: a helper, written from S16). direction holds the duty. created_by: the person who created it, or the calling agent of a helper; NULL
-- only for template-bootstrapped agents (personal agents, automatic room masters); demo-seed roles name the workspace's system principal.
-- Scope columns are copied unchanged to every version. Backfill: template_key from kind ('room_master' → 'room-master', 'personal' → 'personal',
-- specialist of team 'qa' → 'reviewer', other specialists → 'worker'); a personal agent → 'room' (its owner's Home); a room master → 'room' (the
-- room naming it; a master named by more than one room is retired, and boot repair gives each of those rooms its own, 08 §9); a specialist → 'house' (the House of its rooms); a row whose place cannot be derived is retired. Every agent the backfill retires loses its room_member rows and its queued reply
-- requests are cancelled, as 05 Agent definition retire. Then template_key and scope
-- are SET NOT NULL.
ALTER TABLE agent_definition ADD COLUMN template_key text, ADD COLUMN scope text CHECK (scope IN ('room','house','task')),
  ADD COLUMN room_id uuid, ADD COLUMN house_id uuid, ADD COLUMN task_id uuid REFERENCES task, ADD COLUMN created_by uuid,
  ADD FOREIGN KEY (workspace_id, room_id) REFERENCES room (workspace_id, id), ADD FOREIGN KEY (workspace_id, house_id) REFERENCES house (workspace_id, id),
  ADD FOREIGN KEY (workspace_id, created_by) REFERENCES principal (workspace_id, id),
  ADD CONSTRAINT agent_definition_scope_ck CHECK (status = 'retired' OR ((scope = 'room') = (room_id IS NOT NULL)
    AND (scope = 'house') = (house_id IS NOT NULL) AND (scope = 'task') = (task_id IS NOT NULL)));
CREATE INDEX agent_definition_task_idx ON agent_definition (task_id) WHERE task_id IS NOT NULL;
```

## Conversation, feed and notifications
```sql
-- Room feed. Every committed change writes one row; seq = room.last_seq incremented in the same transaction (INV-23).
CREATE TABLE event (id uuid PRIMARY KEY DEFAULT uuidv7(), workspace_id uuid NOT NULL, room_id uuid NOT NULL, seq bigint NOT NULL,
  kind text NOT NULL, subject_kind text NOT NULL, subject_id uuid NOT NULL, actor_principal_id uuid NOT NULL,
  real_principal_id uuid NOT NULL, payload jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (room_id, seq), FOREIGN KEY (workspace_id, room_id) REFERENCES room (workspace_id, id));
-- Chat message; seq equals its message.created event. addressed_ids are agents activated by router rule R2 (max 3).
CREATE TABLE message (id uuid PRIMARY KEY DEFAULT uuidv7(), workspace_id uuid NOT NULL, room_id uuid NOT NULL, seq bigint NOT NULL,
  author_principal_id uuid NOT NULL, real_principal_id uuid NOT NULL, thread_root_id uuid REFERENCES message,
  reply_to_id uuid REFERENCES message, body text NOT NULL, addressed_ids uuid[] NOT NULL DEFAULT '{}',
  run_id uuid, publication_id uuid, about_room_id uuid, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (room_id, seq), FOREIGN KEY (workspace_id, room_id) REFERENCES room (workspace_id, id),
  FOREIGN KEY (workspace_id, author_principal_id) REFERENCES principal (workspace_id, id), CHECK (cardinality(addressed_ids) <= 3));
-- Durable activation of one agent by one message. Processed in arrival order; one running per agent per room.
CREATE TABLE reply_request (id uuid PRIMARY KEY DEFAULT uuidv7(), workspace_id uuid NOT NULL, room_id uuid NOT NULL,
  message_id uuid NOT NULL REFERENCES message, agent_principal_id uuid NOT NULL, requested_by uuid NOT NULL,
  read_only boolean NOT NULL, ask_count int NOT NULL DEFAULT 0 CHECK (ask_count <= 3),
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','answered','declined','failed','cancelled')), created_at timestamptz NOT NULL DEFAULT now(),
  decline_reason text,   -- S4b (migration 0005): why a completed run left the request declined
  resume_at timestamptz); -- S4b (0005): a request stopped by a daily ceiling is queued again and starts at this time (DN-12)
CREATE UNIQUE INDEX reply_request_running_uq ON reply_request (room_id, agent_principal_id) WHERE state = 'running';
-- Durable notification (N11): references a subject, never carries its content; authorized on open. P0 never expires.
CREATE TABLE notification (id uuid PRIMARY KEY DEFAULT uuidv7(), workspace_id uuid NOT NULL, principal_id uuid NOT NULL,
  priority smallint NOT NULL CHECK (priority BETWEEN 0 AND 3), kind text NOT NULL, room_id uuid, subject_kind text NOT NULL, subject_id uuid NOT NULL, dedupe_key text NOT NULL,
  state text NOT NULL DEFAULT 'created' CHECK (state IN ('created','seen','resolved','expired')),
  created_at timestamptz NOT NULL DEFAULT now(), seen_at timestamptz, resolved_at timestamptz, CHECK (NOT (priority = 0 AND state = 'expired')), UNIQUE (principal_id, dedupe_key));
```

## Tasks, attempts and runs
```sql
-- Unit of delegated work (D16, D18). kind 'ask' is an agent-to-agent question; Q-06 limits are enforced by CHECKs and the index. An ask task carries exactly one of asked_from_task_id / asked_from_reply_request_id (task_ask_link_ck, S10b); never parent_task_id.
CREATE TABLE task (id uuid PRIMARY KEY DEFAULT uuidv7(), workspace_id uuid NOT NULL, room_id uuid NOT NULL,
  requested_in_room_id uuid NOT NULL, output_room_id uuid NOT NULL, parent_task_id uuid REFERENCES task,
  depth int NOT NULL DEFAULT 0 CHECK (depth BETWEEN 0 AND 2), kind text NOT NULL CHECK (kind IN ('work','verify','ask')),
  team text, title text NOT NULL, brief text NOT NULL, expected_result text NOT NULL,
  completion_requires text[] NOT NULL DEFAULT '{work}', created_by uuid NOT NULL, owner_principal_id uuid NOT NULL,
  assignee_principal_id uuid, reviewer_principal_id uuid, controller_principal_id uuid,
  control_generation int NOT NULL DEFAULT 0, ownership_generation int NOT NULL DEFAULT 0, status text NOT NULL DEFAULT 'offered'
    CHECK (status IN ('offered','unassigned','active','waiting','recovering','review','done','cancelled','failed')),
  waiting_kind text CHECK (waiting_kind IN ('input','dependency')), waiting_on_principal_id uuid, waiting_message_id uuid,
  current_attempt_no int NOT NULL DEFAULT 0, restart_count int NOT NULL DEFAULT 0, ask_count int NOT NULL DEFAULT 0 CHECK (ask_count <= 3),
  asked_from_task_id uuid REFERENCES task, asked_from_reply_request_id uuid REFERENCES reply_request,
  result jsonb, outcome text CHECK (outcome IN ('pass','fail','none')), stale boolean NOT NULL DEFAULT false, jira_issue_key text,
  tool_grant text[], -- INV-07 child grant; NULL = the assignee definition's grant (S5)
  version int NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, room_id) REFERENCES room (workspace_id, id), FOREIGN KEY (workspace_id, output_room_id) REFERENCES room (workspace_id, id),
  FOREIGN KEY (workspace_id, owner_principal_id) REFERENCES principal (workspace_id, id), CHECK ((status = 'waiting') = (waiting_kind IS NOT NULL)),
  CHECK (completion_requires <@ ARRAY['work','artifact_approval','external_receipt']),
  CONSTRAINT task_ask_link_ck CHECK ((kind = 'ask') = (num_nonnulls(asked_from_task_id, asked_from_reply_request_id) = 1)));
CREATE UNIQUE INDEX task_one_open_ask_per_pair_uq ON task (created_by, assignee_principal_id) WHERE kind = 'ask' AND status NOT IN ('done','cancelled','failed');
-- S16 (D24, additive migration): the reply request whose run delegated this task; the helper limit counts per parent task or per reply request (INV-08).
ALTER TABLE task ADD COLUMN delegated_from_reply_request_id uuid REFERENCES reply_request;
CREATE TABLE task_dependency (task_id uuid NOT NULL REFERENCES task, depends_on_task_id uuid NOT NULL REFERENCES task, PRIMARY KEY (task_id, depends_on_task_id), CHECK (task_id <> depends_on_task_id));
-- Numbered try at a task (D18). An external executor holds a work lease (D23). At most one live attempt per task.
CREATE TABLE attempt (task_id uuid NOT NULL REFERENCES task, attempt_no int NOT NULL CHECK (attempt_no >= 1),
  workspace_id uuid NOT NULL, executor_principal_id uuid NOT NULL, executor_kind text NOT NULL CHECK (executor_kind IN ('internal','external')),
  state text NOT NULL DEFAULT 'starting' CHECK (state IN ('starting','running','stopping','unresolved','ended')),
  outcome text CHECK (outcome IN ('completed','failed','stopped','fenced','released','cancelled')),
  lease_expires_at timestamptz, checkpoint jsonb NOT NULL DEFAULT '{}', stop_requested_at timestamptz,
  stop_confirmed_at timestamptz, stop_evidence text, started_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz,
  PRIMARY KEY (task_id, attempt_no), CHECK ((state = 'ended') = (outcome IS NOT NULL)), CHECK (executor_kind = 'external' OR lease_expires_at IS NULL),
  CHECK (executor_kind = 'internal' OR state = 'ended' OR lease_expires_at IS NOT NULL));
CREATE UNIQUE INDEX attempt_one_live_uq ON attempt (task_id) WHERE state <> 'ended';
-- One disposable harness execution: a chat reply (reply_request) or work on an attempt. Output audience fixed at creation (I-1). token_hash is minted at
-- claim (NULL while queued). control_generation: the room's (reply runs) or task's (attempt runs) value at compile, NULL for read-only runs. tool_grant: computed at compile (07).
-- acting_for_principal_id: the person whose authority bounds the run (05 Run): reply requester, task owner, or the answering room's controller for an ask.
CREATE TABLE run (id uuid PRIMARY KEY DEFAULT uuidv7(), workspace_id uuid NOT NULL, room_id uuid NOT NULL,
  agent_principal_id uuid NOT NULL, agent_definition_id uuid NOT NULL REFERENCES agent_definition,
  reply_request_id uuid REFERENCES reply_request, task_id uuid, attempt_no int, acting_for_principal_id uuid NOT NULL,
  audience_room_id uuid NOT NULL, read_only boolean NOT NULL DEFAULT false, control_generation int, tool_grant text[] NOT NULL DEFAULT '{}',
  state text NOT NULL DEFAULT 'queued'
    CHECK (state IN ('queued','starting','running','paused_provider','completed','failed','stopped')),
  token_hash bytea UNIQUE, token_revoked_at timestamptz, budget_microusd bigint NOT NULL,
  spent_microusd bigint NOT NULL DEFAULT 0, reserved_microusd bigint NOT NULL DEFAULT 0 CHECK (reserved_microusd >= 0), -- reserved: in-flight gateway calls (ruling 4 on #23)
  denied_read_count int NOT NULL DEFAULT 0, -- reads by `get` that were not_found; shown as a count only (10 §3, INV-04)
  error text, created_at timestamptz NOT NULL DEFAULT now(), started_at timestamptz, ended_at timestamptz,
  FOREIGN KEY (task_id, attempt_no) REFERENCES attempt (task_id, attempt_no), FOREIGN KEY (workspace_id, audience_room_id) REFERENCES room (workspace_id, id),
  CHECK ((reply_request_id IS NULL) <> (task_id IS NULL)), CHECK ((task_id IS NULL) = (attempt_no IS NULL)),
  CHECK (state IN ('queued','failed') OR token_hash IS NOT NULL), CHECK (read_only OR state IN ('queued','failed') OR control_generation IS NOT NULL),
  CHECK (state NOT IN ('completed','failed','stopped') OR token_revoked_at IS NOT NULL));
-- What was compiled into a run, and why; sources = [{kind, id, revision, reason}]. Doubles as the watcher's dependency index.
CREATE TABLE manifest (run_id uuid PRIMARY KEY REFERENCES run, workspace_id uuid NOT NULL, audience_principal_ids uuid[] NOT NULL, sources jsonb NOT NULL,
  decision_revision_ids uuid[] NOT NULL DEFAULT '{}', publication_ids uuid[] NOT NULL DEFAULT '{}',
  digest bytea NOT NULL, context text NOT NULL, token_budget int NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX manifest_decisions_gin ON manifest USING gin (decision_revision_ids);
```

## Artifacts, decisions and releases
```sql
-- Markdown artifact (draft). A save names the head revision it was based on (guarded revision).
CREATE TABLE artifact (id uuid PRIMARY KEY DEFAULT uuidv7(), workspace_id uuid NOT NULL, room_id uuid NOT NULL,
  task_id uuid REFERENCES task, title text NOT NULL, head_rev_no int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), FOREIGN KEY (workspace_id, room_id) REFERENCES room (workspace_id, id));
-- based_on/cites hold the effective sets (07 save_draft): declared ∪ the saving run's manifest IDs ∪ carried from the previous head.
CREATE TABLE artifact_revision (id uuid PRIMARY KEY DEFAULT uuidv7(), artifact_id uuid NOT NULL REFERENCES artifact,
  rev_no int NOT NULL, body text NOT NULL, author_principal_id uuid NOT NULL, run_id uuid REFERENCES run,
  based_on_decision_revision_ids uuid[] NOT NULL DEFAULT '{}', cites_publication_ids uuid[] NOT NULL DEFAULT '{}',
  stale boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (artifact_id, rev_no));
CREATE INDEX artifact_revision_decisions_gin ON artifact_revision USING gin (based_on_decision_revision_ids);
-- Decision key in a room scope. release_scope 'house': approved revisions are readable by every House member.
CREATE TABLE decision (id uuid PRIMARY KEY DEFAULT uuidv7(), workspace_id uuid NOT NULL, room_id uuid NOT NULL,
  key text NOT NULL, release_scope text NOT NULL DEFAULT 'room' CHECK (release_scope IN ('room','house')),
  head_rev_no int NOT NULL DEFAULT 0, UNIQUE (room_id, key), FOREIGN KEY (workspace_id, room_id) REFERENCES room (workspace_id, id));
CREATE TABLE decision_revision (id uuid PRIMARY KEY DEFAULT uuidv7(), decision_id uuid NOT NULL REFERENCES decision,
  rev_no int NOT NULL, value text NOT NULL, rationale text NOT NULL DEFAULT '', source_message_ids uuid[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','approved','superseded','rejected','withdrawn')),
  supersedes_revision_id uuid REFERENCES decision_revision, proposed_by uuid NOT NULL, proposed_in_run_id uuid REFERENCES run,
  decided_by uuid, decided_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (decision_id, rev_no), CHECK (status IN ('proposed','withdrawn') OR decided_by IS NOT NULL));
CREATE UNIQUE INDEX decision_one_head_uq ON decision_revision (decision_id) WHERE status = 'approved';
-- Release: exact text crossing from a source room to an audience room. Only the source room's disclosure owner releases it (R1); nothing is automatic.
CREATE TABLE publication (id uuid PRIMARY KEY DEFAULT uuidv7(), workspace_id uuid NOT NULL, source_room_id uuid NOT NULL,
  audience_room_id uuid NOT NULL, task_id uuid REFERENCES task, body text NOT NULL,
  cited_decision_revision_ids uuid[] NOT NULL DEFAULT '{}', allow_external boolean NOT NULL DEFAULT false,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','released','source_updated','superseded','rejected','withdrawn')),
  released_by uuid, released_at timestamptz, superseded_by uuid REFERENCES publication, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, source_room_id) REFERENCES room (workspace_id, id), FOREIGN KEY (workspace_id, audience_room_id) REFERENCES room (workspace_id, id),
  CHECK (state IN ('pending','rejected') OR released_by IS NOT NULL));
CREATE INDEX publication_decisions_gin ON publication USING gin (cited_decision_revision_ids);
```

## Sends, holds, approvals and handoffs
```sql
-- One pending external send (claimed-action protocol). While proposed, artifact_revision_id follows the draft head.
-- target {cloudId, issueKey}; audience is the Jira visibility, {"issue":true} meaning everyone who can see the issue.
CREATE TABLE action (id uuid PRIMARY KEY DEFAULT uuidv7(), workspace_id uuid NOT NULL, room_id uuid NOT NULL,
  task_id uuid REFERENCES task, artifact_id uuid NOT NULL REFERENCES artifact, artifact_revision_id uuid NOT NULL REFERENCES artifact_revision,
  connector text NOT NULL CHECK (connector IN ('jira')), operation text NOT NULL CHECK (operation IN ('comment.create')),
  target jsonb NOT NULL, audience jsonb NOT NULL, created_by uuid NOT NULL,
  state text NOT NULL DEFAULT 'proposed' CHECK (state IN ('proposed','dispatching','posted','failed','unknown','retried','cancelled')),
  claimed_by uuid, claimed_at timestamptz, provider_receipt jsonb, uncertain_since timestamptz, discrepancy jsonb,
  retry_of_action_id uuid UNIQUE REFERENCES action, version int NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, room_id) REFERENCES room (workspace_id, id),
  CHECK (state IN ('proposed','cancelled') OR claimed_by IS NOT NULL), CHECK (state <> 'unknown' OR uncertain_since IS NOT NULL));
-- Blocks dispatch while active: editorial (D14), clearance (disclosure owner, D14), stale (watcher, D04).
CREATE TABLE hold (id uuid PRIMARY KEY DEFAULT uuidv7(), workspace_id uuid NOT NULL, action_id uuid NOT NULL REFERENCES action,
  kind text NOT NULL CHECK (kind IN ('editorial','clearance','stale')), reason text NOT NULL, placed_by uuid NOT NULL,
  publication_id uuid REFERENCES publication, decision_revision_id uuid REFERENCES decision_revision, state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','cleared','void')),
  clear_mode text CHECK (clear_mode IN ('mark_ready','backup_clear','clearance_granted','stale_override','revision_updated')),
  cleared_by uuid, clear_reason text, created_at timestamptz NOT NULL DEFAULT now(), cleared_at timestamptz,
  CHECK ((kind = 'clearance') = (publication_id IS NOT NULL)), CHECK ((kind = 'stale') = (decision_revision_id IS NOT NULL)),
  CHECK ((state = 'cleared') = (clear_mode IS NOT NULL)), CHECK (clear_mode NOT IN ('backup_clear','stale_override') OR coalesce(length(trim(clear_reason)), 0) > 0));
CREATE UNIQUE INDEX hold_one_active_per_source_uq ON hold (action_id, kind, coalesce(publication_id, decision_revision_id, placed_by)) WHERE state = 'active';
-- Publisher approval of the exact revision, target and audience of one action (D14, D15).
CREATE TABLE approval (id uuid PRIMARY KEY DEFAULT uuidv7(), workspace_id uuid NOT NULL, action_id uuid NOT NULL REFERENCES action,
  publisher_principal_id uuid NOT NULL, artifact_revision_id uuid NOT NULL REFERENCES artifact_revision,
  target jsonb NOT NULL, audience jsonb NOT NULL, state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','consumed','retired')),
  retired_reason text CHECK (retired_reason IN ('revision_changed','hold_placed','transfer','grant_revoked','presend_failure','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz, CHECK ((state = 'retired') = (retired_reason IS NOT NULL)));
CREATE UNIQUE INDEX approval_one_live_uq ON approval (action_id) WHERE state IN ('active','consumed');
-- Control lease (temporary control) or full transfer (ownership) of a room or a task (D03, N12).
CREATE TABLE handoff (id uuid PRIMARY KEY DEFAULT uuidv7(), workspace_id uuid NOT NULL, kind text NOT NULL CHECK (kind IN ('lease','transfer')), room_id uuid, task_id uuid REFERENCES task,
  from_principal_id uuid NOT NULL, to_principal_id uuid NOT NULL, state text NOT NULL DEFAULT 'offered'
    CHECK (state IN ('offered','active','pending_checkpoint','accepted','returned','expired','revoked','declined','cancelled')),
  expected_generation int NOT NULL, offer_expires_at timestamptz NOT NULL, lease_expires_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), decided_at timestamptz,
  CHECK ((room_id IS NULL) <> (task_id IS NULL)), CHECK (from_principal_id <> to_principal_id), CHECK (kind = 'lease' OR state NOT IN ('active','returned','revoked')),
  CHECK (kind = 'transfer' OR state NOT IN ('pending_checkpoint','accepted')), CHECK (kind = 'transfer' OR lease_expires_at IS NOT NULL));
CREATE UNIQUE INDEX handoff_one_open_per_target_uq ON handoff (coalesce(room_id, task_id)) WHERE state IN ('offered','active','pending_checkpoint');
```

## Agent-proposed spaces (D25, additive migration 0012)

```sql
ALTER TABLE workspace ADD COLUMN agent_spaces text NOT NULL DEFAULT 'ask' CHECK (agent_spaces IN ('ask','allow'));
-- rooms: [{name, purpose, memberIds[], leadId|null, agentIds[]}], ids resolved by code, immutable.
CREATE TABLE space_proposal (id uuid PRIMARY KEY DEFAULT uuidv7(), workspace_id uuid NOT NULL REFERENCES workspace,
  room_id uuid NOT NULL, proposed_by uuid NOT NULL, acting_for_principal_id uuid NOT NULL, proposed_in_run_id uuid REFERENCES run,
  house_id uuid, new_house_name text CHECK (char_length(new_house_name) BETWEEN 1 AND 100), rooms jsonb NOT NULL,
  state text NOT NULL DEFAULT 'proposed' CHECK (state IN ('proposed','approved','declined')),
  fell_back boolean NOT NULL DEFAULT false, created_via text CHECK (created_via IN ('approval','allow')),
  decided_by uuid, decided_at timestamptz, created_house_id uuid, created_room_ids uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (workspace_id, id) /* FKs to room, principal, house; CHECKs as in the migration */);
ALTER TABLE house ADD COLUMN space_proposal_id uuid REFERENCES space_proposal;
ALTER TABLE room ADD COLUMN space_proposal_id uuid REFERENCES space_proposal, ADD COLUMN purpose text CHECK (char_length(purpose) BETWEEN 1 AND 200);
```

The migration also adds `propose_space` as a new version of every non-retired, never-narrowed `room-master` definition (versions are rows, D24).

## Judgments, spend and jobs
```sql
-- Advisory judgment record (N9). Authorization and state-transition code never reads this table (INV-11).
CREATE TABLE judgment (id uuid PRIMARY KEY DEFAULT uuidv7(), workspace_id uuid NOT NULL, op text NOT NULL CHECK (op IN ('conflict_warning','decision_chip')), op_version int NOT NULL,
  subject_kind text NOT NULL, subject_id uuid NOT NULL, input_digest bytea NOT NULL, model_route text NOT NULL, model text,
  state text NOT NULL DEFAULT 'requested' CHECK (state IN ('requested','decided','abstained','failed','skipped_budget')),
  output jsonb, confidence real, latency_ms int, cost_microusd bigint, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (op, op_version, input_digest));
-- S12a (migration 0007, additive): the subject's room (room cap, reader check) and the room-wide dismissal.
ALTER TABLE judgment ADD COLUMN room_id uuid REFERENCES room, ADD COLUMN dismissed_at timestamptz, ADD COLUMN dismissed_by uuid;
CREATE INDEX judgment_room_day_idx ON judgment (room_id, created_at);
CREATE INDEX judgment_subject_idx ON judgment (subject_kind, subject_id);
-- S11a (migration 0009, additive): one external_agent per person and case-insensitive name; the index behind GET /tokens.
CREATE UNIQUE INDEX principal_external_agent_name_uq ON principal (workspace_id, acts_for_principal_id, lower(display_name)) WHERE kind = 'external_agent';
CREATE INDEX personal_access_token_user_idx ON personal_access_token (workspace_id, user_principal_id);
-- Daily spend ceilings: scope 'ws:<uuid>' per workspace and 'global' per installation. A reservation cannot pass the ceiling:
-- the reserve is a conditional UPDATE (reserved + spent + estimate <= ceiling), not a CHECK, because a settled call may cost
-- more than its estimate; the next reservation is then refused (ruling 3 on #23).
CREATE TABLE spend_day (scope text NOT NULL, day date NOT NULL, ceiling_microusd bigint NOT NULL,
  reserved_microusd bigint NOT NULL DEFAULT 0, spent_microusd bigint NOT NULL DEFAULT 0, PRIMARY KEY (scope, day),
  CHECK (reserved_microusd >= 0 AND spent_microusd >= 0));
-- Background work claimed with FOR UPDATE SKIP LOCKED. lane 'web' = jobs that need internet egress (connectors).
CREATE TABLE job (id uuid PRIMARY KEY DEFAULT uuidv7(), workspace_id uuid, lane text NOT NULL CHECK (lane IN ('web','worker')),
  kind text NOT NULL, payload jsonb NOT NULL, dedupe_key text UNIQUE, run_at timestamptz NOT NULL DEFAULT now(),
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','claimed','done','dead')),
  attempts int NOT NULL DEFAULT 0, max_attempts int NOT NULL DEFAULT 5, locked_until timestamptz, last_error text, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX job_due_idx ON job (lane, run_at) WHERE state = 'queued';
```

Job kinds: `run.start`, `run.watchdog`, `reply_request.resume`, `attempt.lease_expiry`, `attempt.revoke_runs` (`{task_id, attempt_no}`, dedupe `attempt.revoke_runs:<task_id>:<attempt_no>`; enqueued by a stop that could not lock a live run, revokes its token), `handoff.expiry`, `handoff.resume`, `judgment.evaluate`, `notification.expire`, `noop` (lane `worker`; the worker heartbeat check, S0); `action.reconcile`, `action.dispatch_timeout` (lane `web`). A claimed job whose `locked_until` passed returns to `queued`.
