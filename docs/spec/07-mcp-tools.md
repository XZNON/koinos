# 07 · Koinos MCP tools

The Koinos MCP bridge (`packages/mcp`, mounted by `apps/web` at `POST /mcp`, Streamable HTTP, stateless, JSON responses). It is the **only** tool source of an OpenCode run ([08](08-runtime.md) §3): every built-in OpenCode tool is disabled, so what a run can do is exactly the tool list below filtered by its tool grant. It is also the entry for bring-your-own agents (D23). Each tool maps to the same `core` command the HTTP API uses ([06](06-http-api.md)); the bridge adds no authority.

## Bearers

| Bearer | Prefix | Principal (`Actor`) | Authority evaluated as | Valid while |
| --- | --- | --- | --- | --- |
| Run token | `kr_` | `run.agent_principal_id`; `real_principal_id` = same | The agent **and** `run.acting_for_principal_id` (both checks must pass; who that is per run type: [05](05-state-machines.md) Run, Acting-for principal); reads further limited to sources compilable for `run.audience_room_id` (INV-05) | Run non-terminal and `token_revoked_at IS NULL` (INV-30) |
| Personal access token | `kp_` | `personal_access_token.agent_principal_id` (`external_agent`) | `acts_for_principal_id`, i.e. the person (DN-5); writes are labelled "<agent> for <person>" | `revoked_at IS NULL`, `expires_at > now()`, person `active` |

A missing, unknown, revoked or expired bearer → HTTP `401` before any JSON-RPC handling (INV-01, INV-30). The token is hashed with SHA-256 and looked up on every request; `personal_access_token.last_used_at` is updated at most once a minute. `tools/list` returns, for a run token, the intersection of the tool table below with the run's tool grant; for a PAT, the tools marked PAT. A call to a tool not in that list → `forbidden` (the model cannot widen a grant, INV-07).

**Tool grant of a run** (computed at compile time by `core/tools`, stored in `run.tool_grant`): `agent_definition.tool_grant` ∩ by trigger: read-only run (INV-10) → `{get, reply}`; Home run (INV-06) → `{get, reply, save_draft, propose_decision}` writing only to the Home; chat reply run → no `checkpoint`, `report`, `request_input`; `direct_task` only for a run of the room's master agent; attempt run of a delegated child → ⊆ the parent run's grant (INV-07), except that `checkpoint`, `report` and `request_input` are structural (they act on the run's own task) and are never part of the intersection; an attempt run gets them from its definition.

## Calls, idempotency and errors

- Tool inputs and outputs are zod schemas in `packages/contracts/mcp` (`<Tool>Input`, `<Tool>Output`), snake_case. Unknown fields are rejected. Inputs naming a principal, workspace or role for the actor are not accepted (INV-01).
- **Idempotency (INV-24).** Run token: `command_key = run:<run_id>:<tool_call_seq>`, where `tool_call_seq` is the JSON-RPC `id` of the `tools/call` request (a transport retry reuses it). PAT: every mutating tool requires input `command_key` (string 8–100, a fresh uuid per intended effect); the receipt key is `(agent principal, command_key)`. Same key and fingerprint → stored result; other fingerprint → `idempotency_mismatch`.
- **Control generation (INV-22).** For a non-read-only run, the compiler stores the controller's generation in `run.control_generation` (the room's for a reply run, the task's for an attempt run); every mutating call is checked against the current value in the same statement → `stale_generation` (e.g. the lease that triggered the run expired mid-run). PAT calls are checked like the person's own HTTP command: the person must be the controller; mutating PAT tools take `control_generation`.
- **Attempt fencing (INV-18).** Attempt-bound tools (`checkpoint`, `report`, `request_input`, and `delegate`/`ask` from an attempt) take the attempt from the run row (run token) or from inputs `task_id`, `attempt_no` (PAT). The write is guarded in the same statement by `attempt_no = task.current_attempt_no AND attempt.state = 'running'`. A failing guard returns `fenced`, writes one `attempt.late_result` event in the task's room with the rejected input (truncated to 16 KB) and changes nothing else.
- **Errors.** Tool failures return a result with `isError: true` and `structuredContent: { error: { code, message } }`, codes from [06](06-http-api.md) (`not_found`, `forbidden`, `conflict`, `stale_generation`, `head_moved`, `limit_exceeded`, `fenced`, `validation_failed`, `idempotency_mismatch`, `rate_limited`, `connector_unavailable`). `message` never reveals an inaccessible resource (INV-04).
- **Limits.** 60 calls/min per run token, 120/min per PAT; inputs ≤ 64 KB; `body` fields ≤ 20 000 chars. Every call is logged with tool, principal, run, latency and outcome, never inputs or outputs (V1-53).
- **Readiness.** The first authenticated request of a run token (`initialize` or `tools/list`) transitions the run `starting → running` and its attempt `starting → running` (05) in one transaction.

## Tools

Bearer: **R** run token, **P** PAT. Side effects always include the `event` row(s) of the transition (INV-23).

### `get` — R, P
- In: `ref: string`, `after?: int`, `limit?: int (≤200)`. Refs: `context` (R only: this run's compiled context, `after` = page), `message:<id>`, `thread:<message_id>`, `room:<id>`, `room:<id>/messages`, `room:<id>/tasks`, `task:<id>`, `artifact:<id>[@<rev_no>]`, `decision:<id>`, `publication:<id>`; P only: `rooms`, `tasks:mine`, `inbox`.
- Out: `{ ref, kind, revision: int|null, markdown: string, items?: {ref, title}[], next_after?: int }`. Untrusted text is wrapped in `<untrusted>` tags.
- Checks: `check(actor, read, resource)` as the bearer row says. R: the source must also pass the compiler's I-1 predicate for `run.audience_room_id` (readable by every audience principal, or a `released` publication to that room), and a Home run sees only its Home plus what its owner may read in the referenced room (INV-05, INV-06). `ask_only` access reads only publications released to the asker's room (INV-04). Everything else → `not_found`. R `task:<id>` and `room:<id>/tasks` serve only tasks in this run's manifest and never an `ask` task; `task:<id>` returns brief, expected result, status, outcome and result in `<untrusted>`, paged by `after` (12 000 characters a page); `room:<id>/tasks` lists the manifest's tasks of the audience room. R `artifact:<id>[@<rev_no>]` serves only a draft listed in this run's manifest (`kind = artifact`) that still lives in the audience room, else `not_found`: the head revision, or revision `<rev_no>` (a positive integer that exists), as ID and revision numbers and stale flag outside `<untrusted>` and title, author and text inside, paged by `after` (12 000 characters a page). The head is read at call time: a revision saved after the run compiled is served as the head, so `save_draft` can use its number. A revision that cites a publication the run's manifest does not carry (one saved after the run compiled) is `not_found`, so a read never gets round the effective cites (INV-14).
- Side effects: none (reads are not receipted).

### `reply` — R, P
- In: R `{ body }`; P `{ command_key, room_id, body, reply_to_id?, thread_root_id? }`.
- Out: `{ message_id, seq }`.
- Checks: R writes only into `run.audience_room_id` (INV-05); a reply-request run attaches to the originating message (`reply_to_id = reply_request.message_id`, its thread). P: person has `direct` access to `room_id`. An agent's message never activates another agent (INV-08, router ignores agent authors).
- Side effects: `message` (`run_id` set for R), `message.created` event. Reply request stays `running` until the run ends ([08](08-runtime.md) §3).

### `save_draft` — R, P
- In: `{ artifact_id?: uuid, title?: string (new artifact), base_rev_no: int (0 for new), body, based_on_decision_revision_ids: uuid[], cites_publication_ids: uuid[] }` + P `{ command_key, room_id, control_generation }`.
- Out: `{ artifact_id, rev_no, stale: boolean }`.
- Checks: not read-only (INV-10); artifact in the audience room (R) or a room the person controls (P); controller generation; `base_rev_no = head_rev_no` → else `head_moved`; cited publications must be readable in the room.
- **Effective sources.** The model's lists are hints, not the record. The stored `based_on_decision_revision_ids` = declared ∪ the run manifest's `decision_revision_ids` (R) ∪ the previous head's, minus a carried revision whose decision has a newer revision in the set; `cites_publication_ids` = declared ∪ the manifest's `publication_ids` (R) ∪ the previous head's, minus one superseded by a publication in the set. PAT and HTTP saves have no manifest: declared ∪ carried. `stale = true` if any effective `based_on` revision is not the approved head at commit (read under `FOR SHARE`, [08](08-runtime.md) §7).
- Side effects: `artifact_revision` (`run_id` for R, effective sets), `artifact.head_rev_no`; every `proposed` action on the artifact moves to the new revision, active approvals → `retired(revision_changed)` (INV-12), stale holds no longer applicable → `cleared(revision_updated)`, and on every save, for each such action, a clearance hold per effective cited publication with `allow_external = false` and a stale hold per effective `based_on` revision that is not the head, unless one is already active ([05](05-state-machines.md) Hold); `judgment.evaluate` job (conflict warning) if the room has `judgments_enabled`.

### `propose_decision` — R, P
- In: `{ key, value, rationale, release_scope?: 'room'|'house', source_message_ids: uuid[], expected_head_rev_no: int }` + P `{ command_key, room_id }`.
- Out: `{ decision_id, revision_id, rev_no, status: 'proposed' }`.
- Checks: room = audience room (R) or `direct` room (P); `expected_head_rev_no` = head → else `head_moved`; source messages in that room. Never approves (only a `decision_authority` person does, INV-25).
- Side effects: `decision` (new key), `decision_revision` (`proposed_in_run_id` for R); P2 notification to the room's `decision_authority` members.

### `propose_space` — R, P
- In: `{ house_name?: string (1–100, a NEW House; omit for the House of this room), rooms: [{ name (1–100), purpose (1–200), members?: string[] ≤ 20, lead?: string, agents?: string[] ≤ 3 }] (1–8, names unique ignoring case) }` + P `{ command_key, room_id }`. People and agents are named as the room shows them; code resolves them.
- Out: `{ proposal_id, state: 'proposed'|'approved', fell_back, house_id (a House the call created, else null), room_ids }`.
- Checks: tool in the grant, not read-only (R); room = audience room (R) or a room the person can read and post in (P); a `room` or `workroom` only (never private, I-1); names resolve to exactly one reader (people) or direct agent member (agents, addable per INV-31); `lead` among the members; for an existing House every member holds a grant in it; INV-22 generation (R).
- Side effects: `space_proposal`; `ask`: `space_proposal.proposed` and a P2 to the acting-for person. `allow` and the acting-for person may create those places: House and rooms created as that person, `space_proposal.approved`; otherwise it waits with `fell_back`. Only code creates places (INV-32, D25).

### `delegate` — R, P
- In: `{ title, brief, expected_result, kind: 'work'|'verify', assignee_id?: uuid, helper?: { name: string (1–40), duty: string (1–2 000) }, reviewer_id?: uuid, completion_requires?: string[], depends_on?: uuid[], tool_grant?: string[] }` + P `{ command_key, task_id, attempt_no }`. Exactly one of `assignee_id` and `helper`, else `validation_failed`; `helper` is S16 (D24).
- Out: `{ task_id, status, depth }`; `status` is the task status after the acceptance check: `unassigned` (unsuitable), `offered` (a person or an external agent), or `active`/`waiting` (an internal agent accepted).
- Checks: not read-only; controller generation; parent = the run's task (attempt run, fenced) or none (reply-request run, owner = `reply_request.requested_by`); `depth = parent.depth + 1 ≤ 2` → else `limit_exceeded` and P1 escalation to the accountable owner (INV-07, Q-06); child grant = `tool_grant` ∩ caller's grant ∩ assignee definition's grant; no dependency cycle. Suitability (D05) is evaluated at accept: unsuitable → `unassigned` + P1 to owner and lead (V1-22).
- Checks with `helper` (S16, INV-31): the model supplies only `name` and `duty` (any other field inside `helper` → `validation_failed`); not a Home (INV-06); fewer than 3 open tasks assigned to helpers whose `parent_task_id` is the parent task, or whose `delegated_from_reply_request_id` is the run's reply request, counted under a lock on that task or reply request → else `limit_exceeded` and a P1 escalation to the accountable owner (INV-08). No approval: a helper adds no authority (D17, INV-07). `ask` has no helper form.
- Side effects: `task` (`room_id = requested_in_room_id = output_room_id` = audience room, `parent_task_id`, `created_by` = agent, `owner_principal_id` = parent owner or requester, `delegated_from_reply_request_id` = the run's reply request for a reply-request run, S16), `task_dependency` rows; internal agent assignee: accept + attempt 1 + `run.start` job; person assignee: P2 notification.
- Side effects with `helper` (S16), in the same transaction, before the task: an `agent` principal (`display_name` = `name`); `agent_definition` version 1 from template `worker` (kind `work`) or `reviewer` (kind `verify`): kind `specialist`, scope `task`, `task_id`, `accepts = [kind]`, team NULL, the template's `system_prompt`, `direction` = `duty`, `tool_grant` = (`tool_grant`, default the template's, ∩ the caller's grant ∩ the template's) ∪ the template's structural tools (`checkpoint`, `report`, `request_input`), `model_route` = the calling run's route (PAT: the template's default), `created_by` = the calling agent; one `room_member` row (`direct`, no roles, `added_by` = the calling agent) in the task's room only. The helper is the task's assignee and accepts at once (suitable by construction). The task's end retires it ([05](05-state-machines.md) Task, Helper end).

### `ask` — R, P
- In: `{ room_id: uuid, question: string, agent_id?: uuid (default: room master) }` + P `{ command_key, task_id, attempt_no }`.
- Out: `{ task_id, status }` (asynchronous; the answer arrives later as a release).
- Checks: not read-only; not a Home run (INV-06); caller has `direct` or `ask_only` access to `room_id` (INV-04); per-task (`task.ask_count`) or per-reply-request (`reply_request.ask_count`) count < 3, and no open ask from this agent to the target (`task_one_open_ask_per_pair_uq`) → else `limit_exceeded` + P1 escalation (INV-08).
- Side effects: `task` kind `ask` (`room_id` = `output_room_id` = target room, `requested_in_room_id` = caller's audience room, `assignee` = target agent), counter incremented, attempt 1 + `run.start` for the target (acting for the target room's controller, [05](05-state-machines.md) Run). The target's `report` creates a `pending` publication and keeps the result in the target room ([05](05-state-machines.md) Task `report`); nothing reaches the caller's room before the disclosure owner releases it. When it is `released` (or `rejected`), router R4 wakes the asker: an asking task in `waiting`/`dependency` → `active` with a new run on its current attempt, or a new reply request on the original message carrying the same `ask_count` ([08](08-runtime.md) §1). The publication is compiled into that run (§2 of 08).

### `request_input` — R (attempt runs), P
- In: `{ person_id: uuid, question: string }` + P `{ command_key, task_id, attempt_no }`.
- Out: `{ message_id }`.
- Checks: fenced; person has `direct` access to the task's room.
- Side effects: question `message` in the task's room addressed to the person; task `active → waiting` (`input`, `waiting_on_principal_id`, `waiting_message_id`); P1 notification. The run should end its turn; the person's reply in that thread wakes the task (router R3).

### `checkpoint` — R (attempt runs), P
- In: `{ completed_steps: string[], next_step: string, open_questions: string[], evidence_refs: string[], notes?: string }` + P `{ command_key, task_id, attempt_no }`.
- Out: `{ saved_at }`.
- Checks: fenced; serialized checkpoint ≤ 32 KB.
- Side effects: `attempt.checkpoint` merged (brief and expected result always come from the task); `attempt.checkpoint_saved` event.

### `report` — R (attempt runs), P
- In: `{ summary: string, outcome?: 'pass'|'fail'|'none', details?: string, answer?: string (kind ask), evidence_refs: string[], cited_decision_revision_ids: uuid[] }` + P `{ command_key, task_id, attempt_no }`.
- Out: `{ task_status, publication_id? }`.
- Checks: fenced (INV-18); result passes the schema; `answer` required for `ask` tasks.
- Side effects ([05](05-state-machines.md) Task `report`): attempt `ended(completed)`, `task.result`/`outcome`, task → `review` or `done`; result event in `output_room_id`; kind `ask` → `publication` `pending` to `requested_in_room_id` + P1 to the disclosure owner, nothing written to the asking room; a `work`/`verify` parent waiting on it wakes when `done`, an asker only on release or rejection. External attempt: `attempt.lease_expiry` job becomes a no-op.

### `propose_send` — R, P
- In: `{ artifact_id: uuid, issue_key: string, audience?: object (default {"issue": true}) }` + P `{ command_key, control_generation }`.
- Out: `{ action_id, state: 'proposed', holds: {kind, reason}[] }`.
- Checks: not read-only; artifact in the audience room (R) or a room the person controls (P); a live Jira installation exists for the workspace (else `connector_unavailable`, 09 C-4). Agents never approve or confirm; only a real `publisher` person does over HTTP (INV-12, INV-13).
- Side effects: `action` (`proposed`, head revision), clearance holds for the head revision's effective cited publications with `allow_external = false` (P1 to disclosure owners) and stale holds for its non-head effective `based_on` revisions, P1 to the room's publishers.

### `direct_task` — R (room master runs)
- In: `{ task_id: uuid, action: 'stop'|'restart', attempt_no?: int (stop), direction?: string (restart, ≤ 2 000 chars) }`.
- Out: `{ task_status, attempt_no, attempt_state }`.
- Checks: not read-only, not a Home run; the run's agent is `room.master_agent_id` of the task's room (D18) and the acting-for person may read that room; the run is not an attempt run of this task. `stop`: same guard as [05](05-state-machines.md) Attempt `stop` (master), `attempt_no` = current else `fenced`. `restart`: same guard as 05 Task `restart` by master (no live or `unresolved` attempt, INV-19) → else `conflict`.
- Side effects: exactly those of `POST /tasks/:id/stop` or `POST /tasks/:id/restart` ([06](06-http-api.md)), with the master as actor; `direction` is stored on the new attempt's checkpoint `notes`. Nothing else: it cannot cancel, fail, reassign or approve.

### `claim_task` — P
- In: `{ command_key, task_id }`.
- Out: `{ attempt_no, lease_expires_at, task: {title, brief, expected_result, completion_requires}, checkpoint }`.
- Checks: task `offered` with assignee = this agent or the person it acts for (D23), or `unassigned` and the person is owner or lead; no live attempt (`attempt_one_live_uq`); person has `direct` access.
- Side effects: one transaction = task `accept` (assignee = the external agent principal, status `active`) + attempt `current_attempt_no + 1`, `executor_kind = 'external'`, state `running`, `lease_expires_at = now() + 10 min` (DN-7), checkpoint copied from the previous attempt; `attempt.lease_expiry` job at the expiry.

### `renew_lease` — P
- In: `{ command_key, task_id, attempt_no }`. Out: `{ lease_expires_at }`.
- Checks: fenced; `lease_expires_at > now()` → else `fenced`. Sets `lease_expires_at = now() + 10 min` and moves the expiry job's `run_at` (INV-21).

### `release_task` — P
- In: `{ command_key, task_id, attempt_no, reason?: string }`. Out: `{ task_status: 'unassigned' }`.
- Checks: fenced. Side effects: attempt `ended(released)`, task → `unassigned`, P1 to owner (05 Attempt).

## Tool availability

| Tool | Run (chat reply) | Run (attempt) | Run read-only | Home run | PAT |
| --- | --- | --- | --- | --- | --- |
| `get`, `reply` | ✓ | ✓ | ✓ | ✓ | ✓ |
| `save_draft`, `propose_decision` | ✓ | ✓ | — | ✓ (Home only) | ✓ |
| `propose_space` | ✓ | ✓ | — | — | ✓ |
| `delegate`, `ask`, `propose_send` | ✓ | ✓ | — | — | ✓ |
| `checkpoint`, `report`, `request_input` | — | ✓ | — | — | ✓ |
| `direct_task` | ✓ (room master) | ✓ (room master) | — | — | — |
| `claim_task`, `renew_lease`, `release_task` | — | — | — | — | ✓ |

Each run's list is further intersected with `agent_definition.tool_grant`. No other tool exists; adding one is a spec change.
