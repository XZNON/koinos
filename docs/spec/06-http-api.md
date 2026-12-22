# 06 · HTTP API

Every endpoint the V1 UI and the Forge entry call. One Fastify server (`apps/web`), JSON only, zod contracts in `packages/contracts` (`<Name>Body` request, `<Name>Dto` response). JSON fields are camelCase; database names stay snake_case. Paths below are relative to `/api/v1` unless they start with `/forge` or `/healthz`. MCP is in [07](07-mcp-tools.md), the gateway in [08](08-runtime.md).

## Conventions

**Auth column.** `cookie`: `koinos_session` auth session (standalone). `FIT`: Forge Invocation Token in `Authorization: Bearer` via `invokeRemote`. `either`: both. `public`: no actor. The actor comes only from these (INV-01); workspace, principal and role fields in a body are ignored. The workspace is the auth session's `workspace_id` or the FIT installation's workspace; no path carries a workspace ID.

**Persona (demo mode).** Cookie: `auth_session.acting_principal_id` (set by `POST /demo/act-as`). FIT: header `X-Koinos-Act-As: <principalId>` on each request. Both are re-validated on every request against INV-29 (`workspace.demo_mode`, `KOINOS_DEMO_MODE_ALLOWED=true`, real principal is admin, target is a persona of this workspace); any failure → `404 not_found` (a cookie session is also reset to the real person and a `demo.persona_reset` event is written; a deactivated persona takes this path, not `401`). The persona re-check runs before the CSRF check (steps 3 and 2 swap for this one rule): a mutating request that fails both answers `404`, not `403`. `Actor.real_principal_id` is always the signed-in person.

**Request pipeline (fixed order).** 1 authenticate → `401 unauthenticated`. 2 CSRF (every mutating method except FIT-authenticated ones, so public routes such as sign-in and accept are covered too): header `X-Koinos-Csrf: 1` and `Origin` equal to `KOINOS_PUBLIC_URL` → else `403 csrf_failed`. 3 resolve actor and persona. 4 rate limit → `429 rate_limited`. 5 validate body, params and query with zod → `400 validation_failed`. 6 load resource and `check(actor, op, resource)` (INV-02): not visible → `404 not_found` (identical to missing, INV-04); visible but role, control or real-principal requirement missing → `403 forbidden`. 7 command receipt lookup (below). 8 state guards → `409` codes. 9 one transaction: state change, `event`, notifications, jobs, `command_receipt` (INV-23). 10 network I/O after commit, if any.

**Idempotency (INV-24).** Every `POST`, `PUT`, `PATCH` and `DELETE` carries `commandKey` (client uuid v7) in the body, except `POST /demo/act-as` (a session re-point like `/auth/workspace`), routes under `/auth`, `/invitations/preview`, `/invitations/accept` and `/forge`, and the presence heartbeat `POST /rooms/:id/presence`. Fingerprint = SHA-256 of canonical JSON `{routeId, params, body without commandKey}`. Key is `(actor principal, commandKey)` in `command_receipt`. Same key and fingerprint → the stored status and body are returned (`200`/`201` as stored), no new effect. Same key, other fingerprint → `409 idempotency_mismatch`. The receipt commits in the state transaction; a failed command stores nothing. One-time secrets (an invitation `link`, an account-link `code`, a PAT `token`) are stripped from the stored result: a replay returns the same metadata (`expiresAt`, IDs) without the secret.

**Control generation (INV-22).** Rows marked **G** carry `controlGeneration` (room's, or task's for task routes) as seen by the client; it must equal the current value → else `409 stale_generation`. The actor must be the current controller (`403 forbidden` otherwise). Role-gated commands (holds, approvals, releases) never take a generation; a control lease never confers roles (P09).

**Errors.** Envelope `{ "error": { "code", "message", "details"? } }`; `message` is safe to show and never contains content the actor cannot read. Codes (enum `ErrorCode` in contracts, shared with MCP):

| Code | HTTP | When |
| --- | --- | --- |
| `validation_failed` | 400 | zod failure, empty required reason (D14). `details.issues` = zod paths |
| `unauthenticated` | 401 | No, expired, revoked or forged credential. Also: a FIT without `principal` on `/api/v1`; a `Bearer` token never falls back to the cookie; a FIT-only route (`/account-links`) called with a cookie |
| `csrf_failed` / `forbidden` | 403 | CSRF rule / role, controller, real-principal or persona rule |
| `installation_revoked` | 403 | FIT of an uninstalled Forge installation ([09](09-integrations.md) §2.2) |
| `forge_invocation_required` | 403 | Jira confirm or Check again with no usable Forge user token for the publisher ([09](09-integrations.md) §2.4, DN-4); checked before the claim |
| `not_found` | 404 | Missing or not visible (INV-02, INV-04). Also `Bearer` requests and `/forge/*` while `FORGE_APP_ID` is unset, and `X-Koinos-Act-As` without demo mode |
| `conflict` | 409 | State guard failed; `details.current = { state, version? }` (05) |
| `stale_generation` | 409 | `controlGeneration` / `expectedGeneration` outdated |
| `head_moved` | 409 | `baseRevNo` or `expectedHeadRevNo` is not the head; `details.headRevNo` |
| `idempotency_mismatch` | 409 | Reused `commandKey` with a different fingerprint |
| `already_linked` | 409 | Account link: target principal already has an account, or the account already has a principal in that workspace (09 §2.3) |
| `limit_exceeded` | 409 | Delegation depth, Q-06 ask limits, the helper limit (D24); the escalation is already created (INV-08) |
| `fenced` | 409 | Write from a non-current attempt; stored as evidence (INV-18) |
| `connector_unavailable` | 422 / 503 | 422: no connector or no live Forge installation for a Jira operation (09 C-4). 503: Jira was asked and failed (`GET /jira/issues/:key` read `failed`; the UI shows "Jira unavailable"), or a new Forge person could not be named because there was no user token or `/myself` failed (09 §2.2 step 3); nothing is created, the UI offers retry |
| `rate_limited` | 429 | `@fastify/rate-limit`; `Retry-After` set |
| `spend_ceiling_reached` / `kill_switch` / `provider_unavailable` | 429 / 503 / 503 | Gateway refusals (INV-28), surfaced on runs |
| `internal` | 500 | Unexpected; logged with request ID, no body content |

**Status codes.** `200` read or replay, `201` created, `202` accepted with later completion (handoff `pending_checkpoint`, reconcile), `204` no body. Lists return `{ items }`, capped at 200 unless paged.

**Feed and pagination.** `GET /rooms/:id/events?after=<seq>&limit=<n>` (default 100, max 500) returns `{ items: EventDto[], lastSeq, hasMore }` in `seq` order, `seq > after`. `after` is the plain room `seq` (no opaque cursor, Q-13). Access is re-checked on every poll (V1-09); a member who lost access gets `404`. `GET /rooms/:id/messages?before=<seq>&limit=` pages history backwards. `EventDto = { seq, kind, subjectKind, subjectId, actor: PrincipalRef, realPrincipalId, payload, createdAt }`; `PrincipalRef` carries `kind`, `displayName`, `simulated`, `actsFor` (external agents: "<agent> for <person>", DN-5). Event kinds are `<subject>.<transition>` (e.g. `message.created`, `task.status_changed`, `hold.cleared`, `attempt.late_result`, `judgment.decided`).

**Rate limits (defaults).** `/auth/sign-in` and `/invitations/*`: 10/min per IP and per email. Other routes: 300/min per principal.

## Auth, account and invitations (V1-01, V1-02, V1-04)

| Method | Path | Auth | Body | Response | Errors | V1 |
| --- | --- | --- | --- | --- | --- | --- |
| POST | /auth/sign-in | public | `SignInBody {email, password, workspaceId?}` | `SessionDto` + Set-Cookie; default workspace = most recently used | `unauthenticated` (same for unknown email and bad password), `rate_limited` | 01 |
| POST | /auth/sign-out | cookie | — | 204; `auth_session` deleted, cookie cleared | — | 01 |
| GET | /auth/session | either | — | `SessionDto {actor, realPrincipal, workspace{id,name,origin,demoMode}, isAdmin, homeRoomId, workspaces[], personaSwitchAvailable, demoSetupAvailable}` | — | 01, 03 |
| POST | /auth/workspace | cookie | `SwitchWorkspaceBody {workspaceId}` | `SessionDto`; same session row re-pointed | `not_found` | 01 |
| POST | /invitations | either | `CreateInvitationBody {commandKey, kind: member\|password_reset, email?, houseId?, houseLevel?, roomIds[], targetPrincipalId?}` | 201 `{invitation: InvitationDto, link}`; `link` returned once only | `forbidden` (member: workspace or House admin; reset: workspace admin, and only when the target account has no active principal in another workspace, ruling 19; the operator CLI `reset-link` is exempt). A replay returns the metadata without `link` | 02 |
| GET | /invitations | either | — | Pending invitations the actor created or administers | `forbidden` | 02 |
| DELETE | /invitations/:id | either | `{commandKey}` | 204 → `revoked` | `conflict` | 02 |
| POST | /invitations/preview | public | `PreviewInvitationBody {token}` | `{kind, workspaceName, houseName?, email?, expiresAt}` | `not_found` (bad, used, expired) | 02 |
| POST | /invitations/accept | public or cookie | `AcceptInvitationBody {token, email?, password?, displayName?}`: member = new or existing account; reset = new `password`; account_link = sign in or create | `SessionDto` + Set-Cookie. Reset revokes all sessions of the account first | `not_found`, `unauthenticated` (existing account, bad password), `forbidden` (the invitation carries an email and `email` differs, case-insensitive), `conflict` (already a member), `already_linked`, `rate_limited` (5 wrong link codes per account per hour) | 02, 04 |
| POST | /account-links | FIT | `{commandKey}` | 201 `{code, url, expiresAt}` (`account_link` invitation for the FIT principal, 10 min, DN-3) | `already_linked` | 04 |

Tokens travel only in bodies, never in paths or query strings (log hygiene, V1-53).

## Personal access tokens (V1-46)

| Method | Path | Auth | Body | Response | Errors | V1 |
| --- | --- | --- | --- | --- | --- | --- |
| GET | /tokens | either | — | `PatDto[] {id, name, agent: PrincipalRef, createdAt, lastUsedAt, expiresAt, revokedAt}` | — | 46 |
| POST | /tokens | either | `CreatePatBody {commandKey, name, agentName}` | 201 `{pat: PatDto, token: "kp_…", mcpUrl}`; token shown once. Reuses the actor's `external_agent` principal named `agentName` or creates one (`acts_for_principal_id` = actor); expiry 30 days | `forbidden` (persona) | 46 |
| DELETE | /tokens/:id | either | `{commandKey}` | 204; `revoked_at` set; later MCP calls → 401. Live external attempts are not ended; their lease expiry fences them (INV-21) | `not_found` | 46, 47 |

## Demo mode (V1-49)

| Method | Path | Auth | Body | Response | Errors | V1 |
| --- | --- | --- | --- | --- | --- | --- |
| GET | /demo/personas | either | — | `PrincipalRef[]` of personas | `not_found` unless INV-29 holds | 49 |
| POST | /demo/act-as | cookie | `ActAsBody {principalId \| null}` (no `commandKey`) | `SessionDto`; `null` returns to the real principal | `not_found` | 49 |
| POST | /demo/setup | either | `DemoSetupBody {commandKey, issueKey}` | 201 `{houseId}`: sets `workspace.demo_mode = true` (irreversible), seeds V1-50, gives the caller Asha's grants and roles ([10](10-ui.md) §7) | `not_found` (env off, not a real admin, or acting as a persona), `conflict` (demo mode already on or the workspace has Houses; one transaction, nothing written), `connector_unavailable` (422, no live Forge installation), `validation_failed` (`issues: ['issueKey']`: a FIT request whose user token cannot read the issue; a cookie request checks the format only). The seed is `config/demo/*.yaml`; decisions go through `core/decisions`; one system message "Demo set up for <KEY>" and nothing injected later | 49, 50 |
| POST | /demo/faults | either | `DemoFaultBody {commandKey, kind: 'drop_next_jira_reply'}` | 204; held in `web` memory per workspace; the next Jira send is made and its response discarded → `unknown('connection_reset')` | `not_found` unless INV-29 holds or when acting as a persona; `connector_unavailable` (422) without a live installation. Keyed by the installation `cloudId`; consumed only after a `201`; a replayed `commandKey` never re-arms. An `action.fault_injected` event names the arming admin | 44, 49 |

## Places and people (V1-05…V1-08)

| Method | Path | Auth | Body | Response | Errors | V1 |
| --- | --- | --- | --- | --- | --- | --- |
| GET | /home | either | — | `HomeDto {homeRoomId, inbox: NotificationDto[≤5], myTasks: TaskSummaryDto[], openHandoffs: HandoffDto[], houses: {house, rooms[]}[]}` | — | 05, 12 |
| GET | /houses | either | — | Houses where the actor has a grant; a workspace admin sees metadata and grants of every House, never its rooms except through their own grants | — | 06 |
| POST | /houses | either | `CreateHouseBody {commandKey, name}` | 201 `HouseDto`; the creator gets a `full` grant with `isAdmin` | `forbidden` (workspace admin, DN-6) | 06 |
| GET | /houses/:id | either | — | `HouseDto {grants[], rooms[] visible, agents[]}` (`agents`: `AgentDto[]` of the House's `house`-scope agents, D24) | `not_found` | 06, 54 |
| PUT | /houses/:id/grants/:principalId | either | `SetGrantBody {commandKey, level, isAdmin}` | `HouseGrantDto` | `forbidden` (workspace or House admin) | 06 |
| DELETE | /houses/:id/grants/:principalId | either | `{commandKey}` | 204; every `room_member` row of the principal in the House (private rooms included) is deleted in the same transaction; a room they led goes to the earliest-added remaining `user` with a `direct` row (never an agent), else stays leadless, and while a shared room is leadless a House admin with direct access manages it (ruling 18); their controller seat is cleared; publisher roles lost → approvals retired (`grant_revoked`) | `forbidden` | 06, 40 |
| GET | /rooms | either | `?houseId&kind` | `RoomSummaryDto[]` with the actor's `access` (`direct`/`ask_only`); ask-only rooms list name and master only | — | 07, 08 |
| POST | /rooms | either | `CreateRoomBody {commandKey, houseId, kind: room\|private\|workroom, name, memberIds[], agentIds[], originTaskId?}` | 201 `RoomDto`; the same transaction creates the room master from `room-master` (name "<room name> master", `direct` row, `room.master_agent_id`; 05 Agent definition); `agentIds` only add `direct` members and never choose the master (D24) | `forbidden` (DN-6), `validation_failed` (workroom without task; an `agentIds` entry that is a helper, a retired agent or a personal agent, INV-31) | 07, 15 |
| GET | /rooms/:id | either | — | `RoomDto {kind, name, lead, controller (the effective controller: `controller_principal_id`, else the lead; a Home: its owner; null when none), controlGeneration, ownershipGeneration, master, myAccess, myRoles, members[], judgmentsEnabled, lastSeq, openHandoff?, purpose?, proposedBy? (the agent behind an approved space proposal), viewerCan {offerControl (the lead of a non-Home room, no open handoff), control (the viewer is the effective controller)}}` | `not_found` (also for `ask_only`, INV-04) | 07 |
| PATCH | /rooms/:id | either | `UpdateRoomBody {commandKey, name?, judgmentsEnabled?, status?}` | `RoomDto` | `forbidden` (lead) | 07, 36 |
| PUT | /rooms/:id/members/:principalId | either | `SetMemberBody {commandKey, access, roles[]}` | `RoomMemberDto {principal, access, roles, via}`; removing `publisher` retires that publisher's approvals. A `full` House grant wins over any row: `ask_only` for such a member is `validation_failed`. The lead may add an existing agent of the room's House, as before (D24). A helper, a retired agent or a personal agent (whose only room is its owner's Home) is `validation_failed` (INV-31) | `forbidden` (lead) | 08, 40 |
| DELETE | /rooms/:id/members/:principalId | either | `{commandKey}` | 204; the lead or a House admin removes anyone, a member removes themselves | `forbidden`, `conflict` (the lead, the room's master, a helper) | 08 |
| GET | /principals | either | `?q&roomId` | People and agents the actor can see (mentions, assignment): a workspace admin sees all, others see principals sharing a House grant or a room; with `roomId`, the room's readers; never `system` principals | — | 10 |

## Agents (V1-15, V1-54, V1-55)

`AgentDto {principal: PrincipalRef, definitionId, version, templateKey, kind, scope, room?: {id, name}, house?: {id, name}, task?: {id, title}, team, accepts[], toolGrant[], modelRoute, duty, createdBy: PrincipalRef | null, status, rooms: {id, name, access}[] (only rooms the viewer can read), viewerCan: {edit, retire, setRooms}}`. `duty` is `agent_definition.direction`; the DTO replaces the earlier `{definition, kind, team, accepts, direction, modelRoute}`. An agent is visible to whoever `GET /principals` shows it to, otherwise `not_found`. `name` is 1–40 characters, `duty` 1–2,000. These routes are S15; helpers (S16) appear in them but are created only through tasks.

| Method | Path | Auth | Body | Response | Errors | V1 |
| --- | --- | --- | --- | --- | --- | --- |
| GET | /agent-templates | either | — | `{templates: [{key, kind, displayName, duty, accepts[], toolGrant[], modelRoute}], routes: string[]}`: `worker` and `reviewer` with their maxima and defaults, and the route names marked `selectable` ([08](08-runtime.md) §5) | — | 54 |
| GET | /agents/:principalId | either | — | `AgentDto` (current version) | `not_found` | 15, 54 |
| GET | /rooms/:id/agents | either | — | `{items: AgentDto[], viewerCan: {add}}`: the master first, then every agent with a row in the room, helpers included; `add` = the actor may `POST /rooms/:id/agents` | `not_found` | 54, 55 |
| POST | /rooms/:id/agents | either | `CreateAgentBody {commandKey, templateKey: worker\|reviewer, name, duty, toolGrant[], accepts[], modelRoute, team?}` | 201 `AgentDto`: scope `room`, version 1, `createdBy` = actor, `direct` row in this room | `forbidden` (room lead or workspace admin), `validation_failed` (tool grant or `accepts` beyond the template, route not `selectable`, a Home) | 54 |
| POST | /houses/:id/agents | either | `CreateHouseAgentBody {…CreateAgentBody, roomIds[]}` | 201 `AgentDto`: scope `house`, `direct` rows in `roomIds` (rooms of this House, private rooms included) | `forbidden` (House admin or workspace admin), `validation_failed` (as above; a room of another House) | 54 |
| PUT | /agents/:principalId/rooms | either | `SetAgentRoomsBody {commandKey, roomIds[]}` | `AgentDto`; the `house`-scope agent's `direct` rows become exactly `roomIds`; `ask_only` rows untouched | `forbidden` (House admin of its House or workspace admin), `validation_failed` (not scope `house`; a room of another House), `conflict` (removal from a room where it is the assignee of a non-terminal task) | 54 |
| PATCH | /agents/:principalId | either | `UpdateAgentBody {commandKey, version, name?, duty?, toolGrant?, accepts?, modelRoute?, team?}` | `AgentDto` at version + 1 (every edit, a `name` change included; `name` also updates `principal.display_name`); runs keep their pinned version | `forbidden` (the lead of a `room`-scope agent's room, a House admin of a `house`-scope agent's House, or a workspace admin; never a personal agent or a helper), `validation_failed` (as create), `conflict` (`version` not the latest; retired) | 54 |
| POST | /agents/:principalId/retire | either | `{commandKey}` | `AgentDto` (`retired`); its `room_member` rows deleted, its queued reply requests cancelled (05 Agent definition) | `forbidden` (as PATCH), `conflict` (a room's master; the assignee of a non-terminal task; already retired) | 54 |

## Chat, feed, inbox and provenance (V1-09…V1-14, V1-20)

| Method | Path | Auth | Body | Response | Errors | V1 |
| --- | --- | --- | --- | --- | --- | --- |
| GET | /rooms/:id/events | either | `?after&limit&kind` | Feed (Conventions); also the audit trail with actor and real principal | `not_found` | 09, 14 |
| GET | /rooms/:id/messages | either | `?before&limit&threadRootId` | `MessageDto[]` (`readOnly`: the message came from a read-only run, INV-10; the UI labels it `Read-only`; `viewerCan.recordDecision`: set by the server for the viewer, true for a person's message when the viewer is its author or holds `decision_authority` in the room (a subset of who may propose a decision, which any poster may); the S12 "Record?" chip reads only this) | `not_found` | 09 |
| POST | /rooms/:id/messages | either | `PostMessageBody {commandKey, body, replyToId?, threadRootId?, addressedIds[≤3]}` | 201 `{message: MessageDto, replyRequests: ReplyRequestDto[]}`; router runs in the same transaction ([08](08-runtime.md) §1) | `not_found`, `forbidden` (`ask_only`), `validation_failed` (>3 agents, agent not in room) | 09, 10 |
<!-- ReplyRequestDto also carries (S4b): queuePosition (1-based while queued, else null), declineReason (declined only), pausedProvider (run paused_provider), modelAccessOff (failed by the kill switch), resumeAt (queued after a daily ceiling, DN-12).; runId (S7d: the live run of a `running` request, else null) -->
| POST | /reply-requests/:id/cancel | either | `{commandKey}` | `ReplyRequestDto` → `cancelled` | `forbidden` (requester), `conflict` (not `queued`) | 11 |
| POST | /reply-requests/:id/retry | either | `{commandKey}` | 201 new `ReplyRequestDto` for the same message and agent | `conflict` (not `failed`) | 11 |
| GET | /runs/:id/viewer | either | — | `{stop}`: whether the viewer may stop this run now (the rule of `POST /runs/:id/stop`, and the run is still queued or live); the chip's Stop shows only when true | `not_found` (missing, another workspace or unreadable: INV-02, INV-04); `{stop:false}` only when visible and not allowed | 20 |
| POST | /runs/:id/stop | either | `{commandKey}` | 202 `RunDto`; token revoked now, run `stopped` after confirmed stop (Q-03) | `forbidden` (requester, room controller, task controller or owner) | 20 |
| GET | /runs/:id | either | — | `RunDto {state, readOnly, agent, spentMicrousd, budgetMicrousd, error, startedAt, endedAt}` | `not_found` | 19 |
| GET | /messages/:id/provenance | either | — | `{runId, sources: ProvenanceSourceDto[]}`; only manifest sources the viewer may read; others counted as `hiddenCount` | `not_found` | 13 |
| GET | /notifications | either | `?state&priority&after` | `{items: NotificationDto[], unreadCount, p0Count}` (subject reference only, INV-26); P0 first; `after` = last seen notification id | — | 12 |
| POST | /notifications/:id/open | either | `{commandKey}` | `{subject: {kind, id, roomId}}`; re-runs `check`; marks `seen` | `not_found` (lost access) | 12 |
| GET | /rooms/:id/presence | either | — | `{present: PrincipalRef[]}` (30 s window). Presence lives only in `web` memory (one process), is never persisted and is empty after a restart | `not_found` | 09 |
| POST | /rooms/:id/presence | either | — (no commandKey; heartbeat) | 204 | `not_found` | 09 |

## Tasks, delegation and recovery (V1-21…V1-30)

| Method | Path | Auth | Body | Response | Errors | V1 |
| --- | --- | --- | --- | --- | --- | --- |
| GET | /rooms/:id/tasks | either | `?status` | `{items: TaskSummaryDto[], controlGeneration, canCreate}` (board; `canCreate` is the server's answer for `POST /rooms/:id/tasks` G) | `not_found` | 21 |
| GET | /tasks/:id | either | — | `TaskDto {…task, controller (the effective controller: `controller_principal_id`, else the owner), controlGeneration, ownershipGeneration, openHandoff?, attempts[] (each: state, outcome, stopRequestedAt, stopConfirmedAt, stopEvidence, leaseExpiresAt, checkpoint, lateResults[] read from the task room's `attempt.late_result` events), children[], dependencies[], checkpointSummary, escalated, waiting?: {kind, onPrincipalId, messageId, onPerson?: PrincipalRef, question?: string (input only; agent-authored)}, jiraIssueKey, queuedFor?: {principal, agent, kind, team}, viewerCan: {manage, assign, respond, report, review, cancel, fail, stop (an internal attempt that is starting or running, for the controller or room master), restart (recovering, no live attempt, agent assignee, no pending handoff, for the controller), answer (the person a waiting(input) task waits for), offerControl (the owner, no open handoff)}, staleBasis[] ({decisionId, key, revNo, headRevNo} of the cited revisions that are no longer the head; empty unless `stale`)}` (`viewerCan` is the server's role-and-status answer for this viewer; command responses carry all false, so clients reload) | `not_found` | 21, 29 |
| POST | /rooms/:id/tasks **G** | either | `CreateTaskBody {commandKey, controlGeneration, kind: work\|verify, title, brief, expectedResult, completionRequires[], assigneeId?, helper?: {name, duty} (S16), reviewerId?, team?, dependsOn[], jiraIssueKey?, parentTaskId?}` | 201 `TaskDto`; with `parentTaskId` this is `delegate` (depth, INV-07); with `helper` the helper is created as by `delegate` ([07](07-mcp-tools.md)) with the template's default route, the template's tool grant (∩ the parent task's with `parentTaskId`) and `created_by` = actor | `limit_exceeded`, `conflict` (cycle), `validation_failed` (both `assigneeId` and `helper`; `helper` in a Home) | 21, 23, 55 |
| PATCH | /tasks/:id **G** | either | `UpdateTaskBody {commandKey, controlGeneration, version, title?, brief?, expectedResult?, reviewerId?}` | `TaskDto` | `conflict` (version) | 21 |
| POST | /tasks/:id/assign **G** | either | `{commandKey, controlGeneration, assigneeId}` | `TaskDto` → `offered`; unsuitable agent → `unassigned` + P1 to owner and lead (D05) | `forbidden` (owner or lead) | 22 |
| POST | /tasks/:id/accept, /decline | either | `{commandKey}` | `TaskDto` | `forbidden` (assignee), `conflict` | 21 |
| POST | /tasks/:id/dependencies **G** | either | `{commandKey, controlGeneration, dependsOnTaskId}` | `TaskDto`; DELETE `/tasks/:id/dependencies/:depId` removes | `conflict` (cycle) | 21, 27 |
| POST | /tasks/:id/stop | either | `{commandKey, attemptNo}` | 202 `AttemptDto` → `stopping` | `forbidden` (controller or master), `fenced`, `conflict` (external attempt, ruling 5 on #35) | 20, 29 |
| POST | /tasks/:id/restart **G** | either | `{commandKey, controlGeneration, direction?}` | `TaskDto` → `active`, new attempt from checkpoint | `conflict` (not `recovering`, live or `unresolved` attempt INV-19, or a pending handoff gate) | 29 |
| POST | /tasks/:id/cancel, /fail | either | `{commandKey}` | `TaskDto` | `forbidden` (owner) | 21 |
| POST | /tasks/:id/report | either | `ReportBody {commandKey, summary, outcome?, details?, evidenceRefs[], citedDecisionRevisionIds[]}` | `TaskDto` → `review` or `done` (05 Task, person `report`) | `forbidden` (person assignee), `conflict` (not `active`, live attempt, kind `ask`) | 21, 28 |
| POST | /tasks/:id/accept-result, /request-revision | either | `{commandKey, note?}` | `TaskDto` | `forbidden` (reviewer), `conflict` | 28 |
| POST | /tasks/:id/jira-link **G** | either | `{commandKey, controlGeneration, issueKey}` | `TaskDto`; DELETE `/tasks/:id/jira-link` unlinks | `validation_failed` (key format) | 30 |
| GET | /jira/issues/:key | either | — | `JiraIssueDto {key, summary, status, statusCategory, url, readAt}` read synchronously under the viewer's own Forge user token, never stored ([09](09-integrations.md) §3.1); without one `{key, url, available: false}` | `not_found`, `connector_unavailable` | 30, 50 |

## Handoffs (V1-31, V1-32)

| Method | Path | Auth | Body | Response | Errors | V1 |
| --- | --- | --- | --- | --- | --- | --- |
| POST | /handoffs | either | `OfferHandoffBody {commandKey, kind: lease\|transfer, roomId?, taskId?, toPrincipalId, expectedGeneration, leaseMinutes? (≤240, default 30)}` | 201 `HandoffDto` | `forbidden` (owner), `stale_generation`, `conflict` (open handoff) | 31, 32 |
| GET | /handoffs | either | `?mine` | Open handoffs to or from the actor | — | 31 |
| GET | /handoffs/:id | either | — | `HandoffDto {kind, target, from, to, state, expectedGeneration (what accept sends back), offerExpiresAt, leaseExpiresAt?, viewerCan {accept, decline, cancel, return, revoke} (this viewer, same rule as the commands; command responses carry all false), waitingFor? {attempts[], dispatchingActionIds[]} (only in `pending_checkpoint`)}`; visible to grantor and recipient only | `not_found` | 31, 32 |
| POST | /handoffs/:id/accept | either | `{commandKey, expectedGeneration}` | `HandoffDto`: lease `active`; transfer `accepted`, or 202 `pending_checkpoint` | `forbidden`, `stale_generation`, `conflict` | 31, 32 |
| POST | /handoffs/:id/decline, /cancel, /return, /revoke | either | `{commandKey}` | `HandoffDto` | `forbidden`, `conflict` | 31 |

## Decisions, judgments and releases (V1-33…V1-39)

| Method | Path | Auth | Body | Response | Errors | V1 |
| --- | --- | --- | --- | --- | --- | --- |
| GET | /rooms/:id/decisions | either | — | `DecisionDto[]` with head and proposed revisions; house-scope heads of the House included. Each revision carries `viewerCan {approve, reject, withdraw}` (the server's rule: an authority may all three, the proposer may withdraw; false unless `proposed`); clients read only these flags | `not_found` | 33 |
| GET | /workspace/settings | either | — | `WorkspaceSettingsDto {agentSpaces}` | — | 56 |
| PUT | /workspace/settings | either | `{commandKey, agentSpaces: ask\|allow}` | `WorkspaceSettingsDto` | `forbidden` (workspace admin) | 56 |
| GET | /rooms/:id/space-proposals | either | — | `{items: SpaceProposalDto[]}`, newest first, at most 50. `SpaceProposalDto {id, roomId, state, createdVia, fellBack, proposedBy, actingFor, house {id, name, isNew}, rooms[{name, purpose, members, lead, agents}], createdHouseId, createdRoomIds, decidedBy, decidedAt, createdAt, viewerCan {approve, decline}}` | `not_found` | 56 |
| POST | /space-proposals/:id/approve | either | `{commandKey}` | `SpaceProposalDto` | `not_found`, `forbidden`, `conflict` (`details.current.state`), `validation_failed` | 56 |
| POST | /space-proposals/:id/decline | either | `{commandKey}` | `SpaceProposalDto` | `not_found`, `forbidden`, `conflict` | 56 |
| GET | /decisions/:id | either | — | `DecisionDto {revisions[]}` | `not_found` | 33 |
| POST | /rooms/:id/decisions | either | `ProposeDecisionBody {commandKey, key, value, rationale, releaseScope?, sourceMessageIds[], expectedHeadRevNo}` | 201 `DecisionRevisionDto` (`proposed`) | `head_moved`, `forbidden` (`direct` access) | 33, 37 |
| POST | /decision-revisions/:id/approve | either | `{commandKey, expectedHeadRevNo}` | `DecisionRevisionDto` → `approved`; watcher ran ([08](08-runtime.md) §7) | `forbidden` (`decision_authority`), `head_moved` | 33, 34 |
| POST | /decision-revisions/:id/reject, /withdraw | either | `{commandKey}` | `DecisionRevisionDto` | `forbidden` (authority / proposer) | 33 |
| POST | /judgments/:id/dismiss | either | `{commandKey}` | 204; `judgment.dismissed` event (UI hides the chip or warning; no state effect, INV-11) | `not_found` | 36, 37 |
| GET | /rooms/:id/publications | either | `?direction=incoming\|outgoing` | `PublicationDto[]`. `incoming` (audience room) lists only `released` and `source_updated` rows; `outgoing` (all states) is visible to the source room's `direct` members | `not_found` | 38, 39 |
| POST | /rooms/:id/publications | either | `RequestReleaseBody {commandKey, audienceRoomId, body, taskId?, citedDecisionRevisionIds[]}` | 201 `PublicationDto` (`pending`; never released automatically) | `forbidden` | 38 |
| POST | /publications/:id/release | either | `{commandKey, body}` (must equal the pending body exactly) | `PublicationDto` → `released`; message in the audience room | `forbidden` (`disclosure_owner`), `conflict` | 38 |
| POST | /publications/:id/reject, /withdraw | either | `{commandKey}` | `PublicationDto` | `forbidden` | 38 |

## Artifacts, sends, holds and approvals (V1-40…V1-44)

| Method | Path | Auth | Body | Response | Errors | V1 |
| --- | --- | --- | --- | --- | --- | --- |
| GET | /rooms/:id/artifacts | either | — | `ArtifactSummaryDto[]` | `not_found` | 42 |
| GET | /artifacts/:id | either | `?rev` | `ArtifactDto {head, revision{revNo, body, stale, basedOn[], cites[]}, actions[]}` | `not_found` | 42 |
| POST | /rooms/:id/artifacts **G** | either | `CreateArtifactBody {commandKey, controlGeneration, title, body, taskId?, basedOnDecisionRevisionIds[], citesPublicationIds[]}` | 201 `ArtifactDto` (rev 1) | `forbidden` | 42 |
| POST | /artifacts/:id/revisions **G** | either | `SaveDraftBody {commandKey, controlGeneration, baseRevNo, body, basedOnDecisionRevisionIds[], citesPublicationIds[]}` | 201 `ArtifactDto`; stored sources = declared ∪ the previous head's ([07](07-mcp-tools.md) `save_draft`); proposed actions follow the head, approvals retired, stale holds auto-clear, missing clearance and stale holds placed (05 Hold) | `head_moved`, `stale_generation` | 42, 34 |
| POST | /artifacts/:id/actions **G** | either | `ProposeSendBody {commandKey, controlGeneration, connector: jira, operation: comment.create, target{issueKey}, audience}` | 201 `ActionDto` (`proposed`, clearance holds created); `cloudId` from the workspace's installation | `connector_unavailable` (no live Jira installation, 09 C-4) | 43, 41 |
| GET | /actions/:id | either | — | `ActionDto {state, revision, target, audience, holds[], approval?, approvals[] (newest first), viewer {canApprove, canConfirm, canCancel, canSendAgain, canCheckAgain (a real publisher on an unknown action)}, receipt?, discrepancy?, retryOf?}` | `not_found` | 43, 44 |
| POST | /actions/:id/approve | either | `ApproveBody {commandKey, artifactRevisionId, target, audience}` (all must equal the action's current values) | 201 `ApprovalDto` | `forbidden` (`publisher`, real principal, INV-29), `conflict` (hold, mismatch) | 40 |
| POST | /actions/:id/confirm | either (`jira`: Forge user token required) | `{commandKey, approvalId}` | `ActionDto` with the final state of this request: `posted`, `failed`, `unknown`, or `proposed` after a pre-send failure. Claim commits first (INV-13), connector call after, bounded by 09's timeout | `forge_invocation_required`, `forbidden`, `conflict` | 43, 44 |
| POST | /actions/:id/check-again | either (`jira`: Forge user token required) | `{commandKey}` | 202 `ActionDto` after one read-only reconcile (INV-17) | `forge_invocation_required`, `conflict` (not `unknown`) | 44 |
| POST | /actions/:id/send-again | either | `{commandKey, acknowledgeDuplicate: true}` | 201 new `ActionDto` (`retry_of_action_id`; fresh approve and confirm needed) | `forbidden` (publisher), `validation_failed` (no acknowledgement) | 44 |
| POST | /actions/:id/cancel | either | `{commandKey}` | `ActionDto` → `cancelled` | `forbidden`, `conflict` | 43 |
| POST | /actions/:id/holds | either | `PlaceHoldBody {commandKey, reason}` (editorial) | 201 `HoldDto`; approval retired (`hold_placed`) | `forbidden` (`editor`), `conflict` | 35 |
| POST | /holds/:id/mark-ready | either | `{commandKey}` | `HoldDto` → `cleared` | `forbidden` (placer, still `editor`) | 35 |
| POST | /holds/:id/backup-clear | either | `{commandKey, reason}` | `HoldDto`; never sends | `forbidden` (`backup_reviewer`), `validation_failed` (empty reason) | 35 |
| POST | /holds/:id/grant-clearance | either | `{commandKey}` | `HoldDto`; `publication.allow_external = true` | `forbidden` (`disclosure_owner` of source room) | 41 |
| POST | /holds/:id/override-stale | either | `{commandKey, reason}` | `HoldDto` | `forbidden` (`override_stale`), `validation_failed` | 35 |

## Operations (V1-53)

| Method | Path | Auth | Body | Response | Errors | V1 |
| --- | --- | --- | --- | --- | --- | --- |
| GET | /ops/summary | either | `?days=7` | `{spend: [{day, ceiling, spent, reserved}] (own workspace only, micro-USD), globalSpend: {state: ok|reached} (never an amount), jobs: [{lane, queued, oldestQueuedAgeS, dead}] (one entry per lane, own workspace), runs: {failedLast24h, pausedProvider, byError}, killSwitch}` | `forbidden` (workspace admin) | 53 |
| GET | /healthz | public | — | `{ok}`, process up, no I/O; not under `/api/v1` | — | 51 |
| GET | /readyz | public | — | `{ok}` when `SELECT 1` succeeds and applied migrations equal the image's ([12](12-ops.md) §1); else 503 | — | 51 |

## Forge routes (V1-03)

Outside `/api/v1`, FIT-authenticated, no `commandKey` (idempotent by `installation_id`). Semantics are in [09](09-integrations.md).

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| POST | /forge/v1/lifecycle/installed | Forge lifecycle event | 204; creates `workspace` and `forge_installation` if absent (also done lazily by the first FIT request) |
| POST | /forge/v1/lifecycle/uninstalled | Forge lifecycle event | 204; `forge_installation.revoked_at` set; later FITs for it → 403 `installation_revoked` |
| POST | /forge/v1/tick | Forge scheduled trigger (hourly) | 204; refreshes the installation's system token ([09](09-integrations.md) §2.4) |

The SPA (`@fastify/static`) serves `/` and every non-API path. `/gateway/*` is not routed by Caddy ([08](08-runtime.md) §4); `/mcp` is ([07](07-mcp-tools.md)).
