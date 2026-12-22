# 05 · State machines

Each transition is one database transaction that also writes its `event` row, notifications and jobs (INV-23). A transition whose guard fails changes nothing and returns `409 conflict` with the current state. "Actor" is the verified principal (INV-01). States match the `CHECK` lists in [04](04-data-model.md). Terminal states are in **bold**.

## Task

| From | Event | Guard | To | Side effects |
| --- | --- | --- | --- | --- |
| — | `create` / `delegate` | Actor may delegate in the room; depth ≤ 2; child grant ⊆ parent (INV-07); no dependency cycle; with a helper (S16): kind `work` or `verify`, not in a Home, ≤ 3 open helper tasks under the same parent task or reply request (INV-08) | offered, or unassigned without an assignee | Notify assignee (P2) or enqueue its acceptance check; a helper is created first (Agent definition) and accepts at once |
| offered | `accept` | Actor is assignee; agent assignee: suitable ([01](01-glossary.md) Suitability: `kind ∈ accepts`, `direct` access to the task's room, teams match when both are set; D05, D24) | active | Attempt 1 created for an internal agent (`run.start` job); a person assignee works without attempts and reports over HTTP |
| offered | `decline` or suitability fails | — | unassigned | Notify owner and the room lead (P1) |
| unassigned | `assign` | Actor is owner or lead | offered | As `create` |
| active | `request_input` / dependency open | Current attempt (INV-18) | waiting | `waiting_kind`, `waiting_on_principal_id`, `waiting_message_id` set; notify (P1) |
| waiting | reply in thread (router R3) / dependency `done` | — | active | Run on the current attempt |
| active, waiting | internal attempt ended `failed` or `stopped`, or attempt `unresolved` (a person's Stop while `waiting` included; waiting fields cleared) | — | recovering | Notify master and owner (P1) |
| active | external attempt ended `fenced` or `released` (D23) | — | unassigned | Notify owner (P1); owner reassigns |
| recovering | automatic `restart` (same transaction as the end) | Previous attempt ended `failed`; `restart_count = 0` (Q-12). A person's `stop` never auto-restarts | active | New attempt `current_attempt_no + 1`, `restart_count + 1` (counts automatic restarts only), checkpoint copied |
| recovering | `restart` by master (`direct_task`, 07), controller or owner | No live attempt (INV-19) | active | New attempt and checkpoint as above, explicit direction, any count; `restart_count` unchanged |
| recovering | `assign` | Actor is owner or lead; no live or `unresolved` attempt | offered | As `create`; the automatic-restart count is kept |
| recovering | second failure (`restart_count ≥ 1`) | — | recovering | Escalation notification to owner (P1); no automatic restart |
| active | `report` (agent, MCP) | Current attempt; result passes schema | review, or done if no reviewer and `completion_requires = {work}` | Attempt ends `completed`; result stored and its event written in `output_room_id` (for `ask`, the answering room `task.room_id`). Kind `ask`: the answer becomes a `pending` publication to `requested_in_room_id`; nothing is written to the asking room's feed until it is released, and the asker wakes (R4) only on that publication's `released`/`rejected`, never on the ask task's `done` |
| active | `report` by a person (`POST /tasks/:id/report`) | Actor is the person assignee; no live attempt; result passes schema; kind ≠ `ask` | review, or done as above | Same as the agent row without an attempt: result event in `output_room_id`, reviewer or requester notified (P2) |
| review | `accept_result` | Actor is reviewer (person or agent within remit, D16) | **done** | Notify requester (P2); parent task wakes if waiting on it |
| review | `request_revision` | Actor is reviewer | active | New run on a new attempt |
| any non-terminal | `cancel` | Actor is owner | **cancelled** | Stop requested on live attempt; open children stay visible until they report |
| active, recovering | `fail` | Actor is owner | **failed** | Stop requested on live attempt |
| active | decision cited by its last manifest superseded | — | active (`stale = true`) | Reevaluation run for the master; notify owner (P1) |

**Helper end (S16, INV-31).** The transaction that moves a task whose assignee is a helper to **done**, **cancelled** or **failed**, or that assigns it to another principal, deletes the helper's `room_member` row, cancels its `queued` reply requests and retires its definition (Agent definition below), with an `agent.retired` event in the task's room.

## Attempt

| From | Event | Guard | To | Side effects |
| --- | --- | --- | --- | --- |
| — | create (internal) | `attempt_one_live_uq` holds | starting | `run.start` job |
| — | `claim_task` (external, D23) | Actor's PAT agent may take the task; no live attempt | running | `lease_expires_at = now() + lease`; `attempt.lease_expiry` job |
| starting | supervisor reports process up | — | running | — |
| running | `report` accepted | Current attempt | ended (`completed`) | Task → review/done |
| running | its run ends with an attempt-ending outcome (table below) | — | ended (`failed`) | Task → recovering |
| starting, running | `stop` requested (HTTP, or master's `direct_task`) | Actor controls the task or is master | stopping | Abort sent; run token revoked |
| stopping | abort acknowledged or process exited, and token revoked (Q-03) | — | ended (`stopped`) | `stop_confirmed_at`, `stop_evidence` |
| starting, running, stopping | supervisor cannot confirm stop within limit | — | unresolved | Task stays recovering; independent tasks continue |
| unresolved | later confirmation | — | ended (`stopped`) | — |
| running (external) | `renew_lease` | Current attempt; before expiry | running | `lease_expires_at` extended |
| running (external) | lease expiry job | `lease_expires_at ≤ now()` | ended (`fenced`) | Task → unassigned (P1 to owner); later calls rejected, payload stored as `attempt.late_result` event |
| running (external) | `release_task` | Current attempt | ended (`released`) | Task → unassigned; notify owner (P1) |
| any live | task cancelled | — | stopping, or ended (`cancelled`) for external | — |

`ended` is terminal. Writes from an attempt are accepted only while `attempt_no = task.current_attempt_no` and state is `running` (INV-18).

**Run outcomes and the attempt** (normative; [08](08-runtime.md) and INV-20 follow this list). `run.error` values:

| Run outcome | Attempt | Next |
| --- | --- | --- |
| `completed` after `report` (attempt already `ended(completed)`), or after `request_input` / leaving an open `ask` or child (task `waiting`) | not ended by the run's outcome | per Task table |
| `failed` with `no_result` (exit 0 without any of those), `nonzero_exit`, `start_timeout`, `context_overflow`, `wall_clock`, `budget` (the run's own budget), `stream_error` (provider failed after streaming began), `worker_restart` | ends `failed` | Q-12 automatic restart once (INV-20) |
| `stopped` (stop confirmed) | ends `stopped` | waits for explicit `restart` |
| `failed` with `superseded` (claim guard failed: attempt no longer current, or reply request cancelled) | unchanged | nothing; the current attempt has its own run |
| `failed` with `provider_unavailable` (pause outlasted `pause_max_seconds`) | unchanged, `restart_count` unchanged | new run on the same attempt at +60 s ([08](08-runtime.md) §3) |
| `failed` with `spend_ceiling_reached` (workspace or global daily ceiling) | unchanged | new run on the same attempt at 00:05 UTC next day; P1 to owner ([08](08-runtime.md) §5) |
| `failed` with `kill_switch` (`KOINOS_KILL_SWITCH=true` refused a model call, "model access off") | unchanged | nothing; the reply request is `failed` with a visible retry |
| `failed` with `installation_revoked` (queued run of a workspace whose Forge installation was uninstalled) | unchanged | nothing; the workspace is closed |

## Run

| From | Event | Guard | To | Side effects |
| --- | --- | --- | --- | --- |
| queued | worker claims `run.start` | Reply request or attempt still current | starting | Context compiled; manifest written |
| starting | OpenCode session ready with bridge connected | — | running | — |
| running | gateway reports `provider_unavailable` | — | paused_provider | UI "Agent unavailable, retrying"; not a D18 recovery |
| paused_provider | backoff elapsed and provider healthy | — | running | — |
| queued | reply request cancelled by the requester, or the workspace's Forge installation uninstalled, before the claim | — | **failed** (`superseded` / `installation_revoked`) | No token was minted; `token_revoked_at` set; reply request → cancelled / failed |
| running | turn ends normally | — | **completed** | Token revoked; reply request → answered |
| running, paused_provider | error, wall-clock or budget limit, provider pause limit, spend ceiling | — | **failed** | Token revoked; reply request → failed (visible retry); attempt effect per Run outcomes (Attempt) |
| starting, running, paused_provider | stop confirmed | — | **stopped** | Token revoked |

Reply request: `queued → running → answered | declined | failed`; `queued → cancelled` by the requester. A run stopped by a daily spend ceiling sends its request back to `queued` with `resume_at` at 00:05 UTC the next day (DN-12); it starts again then, once. One `running` per agent per room; the next `queued` starts in arrival order.

**Acting-for principal** (`run.acting_for_principal_id`, set when the run is created, never changed). Every run-token call must pass `check` for both the agent and this person, and reads are further limited to sources compilable for `run.audience_room_id` (INV-05, [07](07-mcp-tools.md) Bearers).

| Run | Acting for | Reads (besides I-1 for the audience room) |
| --- | --- | --- |
| Reply-request run (incl. Home) | `reply_request.requested_by` (the person whose message activated it; for an R4 ask wake, the original requester) | What that person may read; a Home run only its Home plus the referenced room (INV-06) |
| Attempt run, task kind `work`/`verify` | `task.owner_principal_id` (the accountable person) | What the owner may read; audience `task.output_room_id` |
| Attempt run, task kind `ask` | The answering room's controller at run creation (`room.controller_principal_id`, else its owner) | Only what is compilable for the answering room `task.room_id`; the asker and its person gain no read. The question text is the only input from the asking room |

## Agent definition

States `ready`, `suspended` (not used by D24), `retired` (`agent_definition.status`; versions are rows, D24). Events `agent.created`, `agent.updated`, `agent.rooms_changed` and `agent.retired` are written in every room where the agent has or had a `direct` row in that transaction.

| From | Event | Guard | To | Side effects |
| --- | --- | --- | --- | --- |
| — | room created (`POST /rooms`: room, private room or workroom) | — | ready | Room master from `room-master`: name "<room name> master", scope `room`, `created_by` NULL, `direct` row, `room.master_agent_id` (S15) |
| — | first Home message | — | ready | Personal agent from `personal`, scope `room` (the Home), `created_by` NULL, `direct` row in the Home; never a room master and never a member of another room (INV-31) |
| — | `create` (`POST /rooms/:id/agents`, `POST /houses/:id/agents`) | Actor is the room's lead, a House admin of the House, or a workspace admin; template `worker` or `reviewer`; tool grant and `accepts` ⊆ the template's; route `selectable`; not a Home | ready (version 1) | `agent` principal named `name`; scope `room` (that room) or `house` (that House); `created_by` = actor; `direct` rows, no roles, in the room or in each listed room of the House (S15) |
| ready | `edit` (`PATCH /agents/:id`) | Actor as for `create`, for the agent's room or House; the expected `version` is the latest; scope not `task`; template not `personal` | ready (version + 1) | Fields not given are copied; `name` updates `principal.display_name`; runs keep their pinned version (S15) |
| ready | `set_rooms` (`PUT /agents/:id/rooms`) | Scope `house`; actor is a House admin of its House or a workspace admin; rooms of that House; no listed removal from a room where it is the assignee of a non-terminal task | ready | Its `direct` rows become exactly the listed rooms; `ask_only` rows untouched (S15) |
| ready | boot template sync | The template's `system_prompt` changed, or the tool grant or `accepts` is not ⊆ the template's | ready (version + 1) | [08](08-runtime.md) §9 (S15) |
| ready | `retire` (`POST /agents/:id/retire`) | Actor as for `edit`; not the `room.master_agent_id` of a room; not the assignee of a non-terminal task (else `conflict`) | **retired** | Every version `retired`; every `room_member` row of the agent deleted; its `queued` reply requests `cancelled`; live runs are not stopped and finish on their pinned version (S15) |
| — | `delegate`, or task `create` with `helper` | As the Task `create` row with a helper | ready | Principal, scope `task` definition from `worker` (kind `work`) or `reviewer` (kind `verify`) and one `direct` row in the task's room ([07](07-mcp-tools.md) `delegate`) (S16) |
| ready (helper) | its task → done, cancelled or failed, or assigned to another principal | — | **retired** | Its `room_member` row deleted and its `queued` reply requests cancelled in the same transaction (INV-31) (S16) |

A retired agent has no `direct` row, so it is never suitable. Retiring is refused while it is the assignee of a non-terminal task: the owner cancels or reassigns that task first.

## Hold

| From | Event | Guard | To | Side effects |
| --- | --- | --- | --- | --- |
| — | `place_hold` (editorial) | Actor has `editor` role; action `proposed` | active | Active approval retired (`hold_placed`); notify publisher (P1) |
| — | `propose_send`, or any draft save while the action is `proposed`, whose revision's **effective** cites ([07](07-mcp-tools.md) `save_draft`) include a publication with `allow_external = false` | No active clearance hold for that publication (`hold_one_active_per_source_uq`) | active (clearance) | Notify disclosure owner (P1); active approval retired (`hold_placed`) |
| — | watcher: action revision's effective `based_on` includes the superseded revision; or `propose_send` / draft save onto a revision whose effective `based_on` includes a non-head revision | No active stale hold for that revision | active (stale) | Notify action creator (P1); active approval retired (`hold_placed`) |
| active (editorial) | `mark_ready` | Actor placed the hold and still holds `editor` | **cleared** (`mark_ready`) | Notify publisher; send still needs confirm |
| active (editorial) | `backup_clear` | Actor has `backup_reviewer`; reason non-empty (D14) | **cleared** (`backup_clear`) | Audit event names actor and reason; never sends |
| active (clearance) | `grant_clearance` | Actor is `disclosure_owner` of the publication's source room | **cleared** (`clearance_granted`) | `publication.allow_external = true` |
| active (stale) | `override_stale` | Actor has `override_stale`; reason non-empty | **cleared** (`stale_override`) | Audit event |
| active (stale) | action moved to a revision not based on the superseded revision | — | **cleared** (`revision_updated`) | — |
| active | action reaches a terminal state | — | **void** | — |

## Approval

| From | Event | Guard | To | Side effects |
| --- | --- | --- | --- | --- |
| — | `approve` | Actor has `publisher` in the room and is a real principal; action `proposed`; no active hold; revision = action's revision | active | Binds `(artifact_revision_id, target, audience)` |
| active | dispatch claim | INV-13 | consumed | — |
| consumed | connector outcome `not_sent`: the request definitely had no effect | — | **retired** (`presend_failure`) | Publisher re-approves |
| active | action revision, target or audience changes | — | **retired** (`revision_changed`) | — |
| active | hold placed | — | **retired** (`hold_placed`) | — |
| active | full transfer accepted on the room or task (D15) | — | **retired** (`transfer`) | Notify publisher (P1): fresh approval needed |
| active | publisher loses `publisher` role | — | **retired** (`grant_revoked`) | Card shows "Needs a publisher" |
| active | action cancelled | — | **retired** (`cancelled`) | — |

`consumed` is terminal except for the pre-send failure row. A control lease never changes an approval.

## Action (external send)

| From | Event | Guard | To | Side effects |
| --- | --- | --- | --- | --- |
| — | `propose_send` | Actor may edit the artifact; a live Jira installation (else `connector_unavailable`); target issue on the workspace's site | proposed | Clearance and stale holds from the head revision's effective sources (Hold) |
| proposed | draft saved | — | proposed | `artifact_revision_id` = new head; approvals retired; holds for the new revision's effective sources (Hold) |
| proposed | `confirm_send` (claim) | INV-13: actor's active approval matches; no active hold; actor still publisher; real principal; Jira: the publisher's Forge user token is present in this request (DN-4), checked before the claim | dispatching | Approval consumed; connector call made after commit |
| dispatching | connector `confirmed` | Receipt verified (issue, author, marker) | **posted** | `provider_receipt`; notify room (P2) |
| dispatching | connector `definitively_rejected` (provider refused) | — | **failed** | Notify publisher (P1) with reason |
| dispatching | connector outcome `not_sent` (auth expired, rate limited, connect failed): the request definitely had no effect | — | proposed | Approval retired (`presend_failure`); publisher re-confirms |
| dispatching | connector `unknown` (timeout, lost reply) | — | unknown | `uncertain_since`; P0 pinned notification to publisher (D19); `action.reconcile` job |
| dispatching | `action.dispatch_timeout` job (`claimed_at` + 60 s), or the `web` boot sweep (every `dispatching` action claimed before this process started) | Still `dispatching` | unknown | As the row above (P0, `action.reconcile`). The claim transaction enqueues the timeout job; a deploy or crash mid-confirm therefore never leaves `dispatching` behind (INV-17, INV-22) |
| unknown | reconcile finds one matching comment | Marker, issue, author, body match | **posted** | P0 resolved, updated to "Posted" with link |
| unknown | reconcile finds a mismatch or several matches | — | unknown | `discrepancy` stored for the publisher |
| unknown | `send_again` | Publisher choice after the duplicate warning; fresh approval | **retried** | New action with `retry_of_action_id`; reconcile of the original continues for audit |
| proposed | `cancel` | Actor created it or is publisher | **cancelled** | Holds void; approvals retired |

A connector result that arrives after the timeout moved the action to `unknown` is applied as a reconcile result (`confirmed` → `posted`; anything else leaves `unknown`); it never re-sends.

## Handoff: control lease

| From | Event | Guard | To | Side effects |
| --- | --- | --- | --- | --- |
| — | `offer_lease` | Actor is current owner (room lead or task owner); recipient has access | offered | Notify recipient (P1) |
| offered | `accept` | Actor is recipient; access still valid; `expected_generation` = current `control_generation` | active | `controller_principal_id` = recipient; `control_generation + 1` |
| offered | `decline` / `cancel` / offer expiry | — | **declined** / **cancelled** / **expired** | — |
| active | `return` (recipient) | — | **returned** | Controller = owner; `control_generation + 1` |
| active | `revoke` (grantor) | — | **revoked** | As return |
| active | lease expiry job | `lease_expires_at ≤ now()` | **expired** | As return; holds and approvals untouched |

## Handoff: full transfer

| From | Event | Guard | To | Side effects |
| --- | --- | --- | --- | --- |
| — | `offer_transfer` | Actor is current owner; recipient may receive the room or task | offered | Notify recipient (P1) |
| offered | `accept` at a safe checkpoint | Recipient access valid; `expected_generation` = `ownership_generation`; no live attempt in target; no action `dispatching` (INV-22) | **accepted** | Owner/lead = recipient; controller = recipient; both generations + 1; all active approvals in target retired (`transfer`, INV-15) |
| offered | `accept` at an unsafe point | Same guards except the checkpoint | pending_checkpoint | Freeze new runs in target; UI offers "cancel running work" |
| pending_checkpoint | last live attempt ends and no dispatch in flight | Guards rechecked | **accepted** | As above |
| offered, pending_checkpoint | `decline` / `cancel` / offer expiry | — | **declined** / **cancelled** / **expired** | Freeze lifted |

## Publication (release)

| From | Event | Guard | To | Side effects |
| --- | --- | --- | --- | --- |
| — | answer to an `ask`, or `request_release` | — | pending | Notify disclosure owner (P1). Nothing is released automatically, whatever the citations: the body is free text from the source room. House-scope decision heads reach other rooms' runs directly (compiler section 3), not as publications |
| pending | `release` | Actor is `disclosure_owner` of the source room; exact body | released | Message in audience room with `publication_id` |
| pending | `reject` | As above | **rejected** | Asker sees "no shareable answer yet"; router R4 wakes the asker |
| released | a cited decision revision superseded (Q-02) | — | source_updated | Audience sees "Source updated · re-release pending"; disclosure owner P1 |
| source_updated | new publication released for the same task | — | **superseded** | `superseded_by` set |
| released, source_updated | `withdraw` | Disclosure owner | **withdrawn** | Future compilation excludes it |

## Decision revision

`proposed → approved` (`approve` by `decision_authority`; guard: `decision.head_rev_no` equals the expected head; the previous approved revision → **superseded** and the watcher runs in the same transaction, INV-25). `proposed → rejected | withdrawn` (terminal).

## Space proposal

| From | Event | Guard | To | Side effects |
| --- | --- | --- | --- | --- |
| — | `propose` | Setting `ask`; or `allow` and the acting-for person lacks the authority (`fell_back`) | proposed | `space_proposal.proposed` (actor = agent); P2 to the acting-for person |
| — | `propose` | `allow` and the acting-for person has the authority | approved (`created_via = allow`) | places created as that person; `space_proposal.approved` |
| proposed | `approve` | `room.read` on the proposal room (else `not_found`); creation authority (DN-6, else `forbidden`); state `proposed` under `FOR UPDATE` (else `conflict`) | approved (`created_via = approval`) | places created as the approver; `space_proposal.approved`; notifications resolved |
| proposed | `decline` | `room.read`; creation authority or the acting-for person | declined | `space_proposal.declined`; notifications resolved |

Approve revalidates every id and re-runs `validateCreate`; a failure rolls back and the proposal stays `proposed`. The agent is never the actor of a place write (INV-32).

## Invitation

| From | Event | Guard | To | Side effects |
| --- | --- | --- | --- | --- |
| — | `invite` | Actor is workspace admin or House admin of `house_id` | pending | Link returned once to the inviter |
| pending | `accept` | Token hash matches; `expires_at > now()` | **accepted** | Member: account and principal, House grant, room_member rows, Home. Reset: new password, all sessions revoked. Link: `user_account_id` set on the target (Forge) principal |
| pending | `revoke` / expiry | — | **revoked** / **expired** | — |
