# 05 · State machines

Each transition is one database transaction that also writes its `event` row, notifications and jobs (INV-23). A transition whose guard fails changes nothing and returns `409 conflict` with the current state. "Actor" is the verified principal (INV-01). States match the `CHECK` lists in [04](04-data-model.md). Terminal states are in **bold**.

## Task

| From | Event | Guard | To | Side effects |
| --- | --- | --- | --- | --- |
| — | `create` / `delegate` | Actor may delegate in the room; depth ≤ 2; child grant ⊆ parent (INV-07); no dependency cycle | offered, or unassigned without an assignee | Notify assignee (P2) or enqueue its acceptance check |
| offered | `accept` | Actor is assignee; agent assignee: `kind ∈ accepts` and team matches (D05) | active | Attempt 1 created for an internal agent (`run.start` job) |
| offered | `decline` or suitability fails | — | unassigned | Notify owner and the room lead (P1) |
| unassigned | `assign` | Actor is owner or lead | offered | As `create` |
| active | `request_input` / dependency open | Current attempt (INV-18) | waiting | `waiting_kind`, `waiting_on_principal_id`, `waiting_message_id` set; notify (P1) |
| waiting | reply in thread (router R3) / dependency `done` | — | active | Run on the current attempt |
| active | internal attempt ended `failed` or `stopped`, or attempt `unresolved` | — | recovering | Notify master and owner (P1) |
| active | external attempt ended `fenced` or `released` (D23) | — | unassigned | Notify owner (P1); owner reassigns |
| recovering | automatic `restart` (same transaction as the end) | Previous attempt ended `failed`; `restart_count = 0` (Q-12). A person's `stop` never auto-restarts | active | New attempt `current_attempt_no + 1`, `restart_count + 1`, checkpoint copied |
| recovering | `restart` by master, controller or owner | No live attempt (INV-19) | active | As above; explicit direction, any count |
| recovering | second failure (`restart_count ≥ 1`) | — | recovering | Escalation notification to owner (P1); no automatic restart |
| active | `report` | Current attempt; result passes schema | review, or done if no reviewer and `completion_requires = {work}` | Attempt ends `completed`; result stored and shown in `requested_in_room_id`; kind `ask`: the answer becomes a publication to `requested_in_room_id` |
| review | `accept_result` | Actor is reviewer (person or agent within remit, D16) | **done** | Notify requester (P2); parent task wakes if waiting on it |
| review | `request_revision` | Actor is reviewer | active | New run on a new attempt |
| any non-terminal | `cancel` | Actor is owner | **cancelled** | Stop requested on live attempt; open children stay visible until they report |
| active, recovering | `fail` | Actor is owner | **failed** | Stop requested on live attempt |
| active | decision cited by its last manifest superseded | — | active (`stale = true`) | Reevaluation run for the master; notify owner (P1) |

## Attempt

| From | Event | Guard | To | Side effects |
| --- | --- | --- | --- | --- |
| — | create (internal) | `attempt_one_live_uq` holds | starting | `run.start` job |
| — | `claim_task` (external, D23) | Actor's PAT agent may take the task; no live attempt | running | `lease_expires_at = now() + lease`; `attempt.lease_expiry` job |
| starting | supervisor reports process up | — | running | — |
| running | `report` accepted | Current attempt | ended (`completed`) | Task → review/done |
| running | process exits non-zero / run `failed` | — | ended (`failed`) | Task → recovering |
| starting, running | `stop` requested | Actor controls the task or is master | stopping | Abort sent; run token revoked |
| stopping | abort acknowledged or process exited, and token revoked (Q-03) | — | ended (`stopped`) | `stop_confirmed_at`, `stop_evidence` |
| starting, running, stopping | supervisor cannot confirm stop within limit | — | unresolved | Task stays recovering; independent tasks continue |
| unresolved | later confirmation | — | ended (`stopped`) | — |
| running (external) | `renew_lease` | Current attempt; before expiry | running | `lease_expires_at` extended |
| running (external) | lease expiry job | `lease_expires_at ≤ now()` | ended (`fenced`) | Task → unassigned (P1 to owner); later calls rejected, payload stored as `attempt.late_result` event |
| running (external) | `release_task` | Current attempt | ended (`released`) | Task → unassigned; notify owner (P1) |
| any live | task cancelled | — | stopping, or ended (`cancelled`) for external | — |

`ended` is terminal. Writes from an attempt are accepted only while `attempt_no = task.current_attempt_no` and state is `running` (INV-18).

## Run

| From | Event | Guard | To | Side effects |
| --- | --- | --- | --- | --- |
| queued | worker claims `run.start` | Reply request or attempt still current | starting | Context compiled; manifest written |
| starting | OpenCode session ready with bridge connected | — | running | — |
| running | gateway reports `provider_unavailable` | — | paused_provider | UI "Agent unavailable, retrying"; not a D18 recovery |
| paused_provider | backoff elapsed and provider healthy | — | running | — |
| running | turn ends normally | — | **completed** | Token revoked; reply request → answered |
| running, paused_provider | error, wall-clock or budget limit | — | **failed** | Token revoked; reply request → failed (visible retry) |
| starting, running, paused_provider | stop confirmed | — | **stopped** | Token revoked |

Reply request: `queued → running → answered | declined | failed`; `queued → cancelled` by the requester. One `running` per agent per room; the next `queued` starts in arrival order.

## Hold

| From | Event | Guard | To | Side effects |
| --- | --- | --- | --- | --- |
| — | `place_hold` (editorial) | Actor has `editor` role; action `proposed` | active | Active approval retired (`hold_placed`); notify publisher (P1) |
| — | action created citing a publication with `allow_external = false` | — | active (clearance) | Notify disclosure owner (P1) |
| — | watcher: action revision based on a superseded decision revision | — | active (stale) | Notify action creator (P1) |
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
| — | `propose_send` | Actor may edit the artifact; target issue linked to the workspace's site | proposed | Clearance holds created |
| proposed | draft saved | — | proposed | `artifact_revision_id` = new head; approvals retired |
| proposed | `confirm_send` (claim) | INV-13: actor's active approval matches; no active hold; actor still publisher; real principal; Jira: the publisher's Forge user token is present in this request (DN-4), checked before the claim | dispatching | Approval consumed; connector call made after commit |
| dispatching | connector `confirmed` | Receipt verified (issue, author, marker) | **posted** | `provider_receipt`; notify room (P2) |
| dispatching | connector `definitively_rejected` (provider refused) | — | **failed** | Notify publisher (P1) with reason |
| dispatching | connector outcome `not_sent` (auth expired, rate limited, connect failed): the request definitely had no effect | — | proposed | Approval retired (`presend_failure`); publisher re-confirms |
| dispatching | connector `unknown` (timeout, lost reply) | — | unknown | `uncertain_since`; P0 pinned notification to publisher (D19); `action.reconcile` job |
| unknown | reconcile finds one matching comment | Marker, issue, author, body match | **posted** | P0 resolved, updated to "Posted" with link |
| unknown | reconcile finds a mismatch or several matches | — | unknown | `discrepancy` stored for the publisher |
| unknown | `send_again` | Publisher choice after the duplicate warning; fresh approval | **retried** | New action with `retry_of_action_id`; reconcile of the original continues for audit |
| proposed | `cancel` | Actor created it or is publisher | **cancelled** | Holds void; approvals retired |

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
| — | answer to an `ask`, or `request_release` | — | pending, or released (`auto`) if every cited source is an approved decision with `release_scope = 'house'` | Notify disclosure owner (P1) when pending |
| pending | `release` | Actor is `disclosure_owner` of the source room; exact body | released | Message in audience room with `publication_id` |
| pending | `reject` | As above | **rejected** | Asker sees "no shareable answer yet" |
| released | a cited decision revision superseded (Q-02) | — | source_updated | Audience sees "Source updated · re-release pending"; disclosure owner P1 |
| source_updated | new publication released for the same task | — | **superseded** | `superseded_by` set |
| released, source_updated | `withdraw` | Disclosure owner | **withdrawn** | Future compilation excludes it |

## Decision revision

`proposed → approved` (`approve` by `decision_authority`; guard: `decision.head_rev_no` equals the expected head; the previous approved revision → **superseded** and the watcher runs in the same transaction, INV-25). `proposed → rejected | withdrawn` (terminal).

## Invitation

| From | Event | Guard | To | Side effects |
| --- | --- | --- | --- | --- |
| — | `invite` | Actor is workspace admin or House admin of `house_id` | pending | Link returned once to the inviter |
| pending | `accept` | Token hash matches; `expires_at > now()` | **accepted** | Member: account and principal, House grant, room_member rows, Home. Reset: new password, all sessions revoked. Link: `user_account_id` set on the target (Forge) principal |
| pending | `revoke` / expiry | — | **revoked** / **expired** | — |
