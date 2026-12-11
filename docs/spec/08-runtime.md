# 08 · Runtime

How agent work runs: routing, context compilation, the OpenCode supervisor, the egress lock, the model gateway, judgments, the watcher and the job kinds. Tables, states and invariants are from [04](04-data-model.md), [05](05-state-machines.md) and [03](03-invariants.md).

## 1. Participation router (`core/chat/router`, INV-09)

Pure function `route(message, roomSnapshot, waitingTasks) → Activation[]`, called inside the `POST /rooms/:id/messages` transaction. Rules in order; the first matching rule decides; anything else activates **nobody** (Q-05).

Read-only at run start (Q3 on #36): `reply_request.read_only` is fixed at mention time, but control can change while a request waits. At claim, a reply run whose requester is no longer the effective controller becomes read-only (run and request) before its context and tool grant are computed.

| Rule | Condition | Activates |
| --- | --- | --- |
| R1 | Room is a Home (`kind = 'home'`), or a `private` room whose members are exactly one person and one agent, and the author is that person | That agent (Home: the owner's personal agent) |
| R2 | Author is a person and the message names agents explicitly: `addressedIds` (composer selection or @mention resolved by the UI), or `replyToId` targets an agent's message (that agent is added) | Each named agent that is a member of the room or its master and is not a helper (scope `task`, D24), deduplicated, max 3 (`validation_failed` above) |
| R3 | `threadRootId` equals `task.waiting_message_id` of a `waiting`/`input` task and the author is `waiting_on_principal_id` | Wakes that task: new run on the current attempt (05 `waiting → active`) |
| R4 | Not a message: task lifecycle (offer or accept to an internal agent, dependency `done`, `request_revision`, restart, an `ask` publication `released` or `rejected` for the asker, a watcher reevaluation) | The task's assignee, or the room master for reevaluation |

- **R3 is checked first** (ruling 10 on #35): a reply in the waiting thread by the person waited on wakes that task only, even in a private one-person-one-agent room or when it also names an agent. A wake makes no `reply_request`; its run is on the live current attempt and counts no restart. A pending handoff does not block it (runs on a live attempt continue, #36 Q5).
- An author with `principal.kind` in (`agent`, `external_agent`, `system`) never activates anyone via R1–R3 (INV-08).
- Each R1/R2 activation inserts one `reply_request` (`queued`, `read_only` = author is not the room's current controller, INV-10; `requested_by` = actor) and stores the agents in `message.addressed_ids`.
- Queue per `(room_id, agent_principal_id)` in `created_at` order, one `running` at a time (`reply_request_running_uq`). A `run` (`queued`) and a `run.start` job are created for a request only when no other request of that pair is `queued` or `running`; when a request reaches a terminal state, the same transaction creates the run and job for the next `queued` one.
- R4 for an `ask` released to a reply-request asker: a new `reply_request` for the asking agent on the original message, `ask_count` copied, `read_only` copied.
- A transfer in `pending_checkpoint` freezes new runs in its target (05): activations are recorded as `queued` and start after the handoff settles. Only new attempts and new reply runs in the target wait: runs on an already-live attempt continue, so the transfer can reach its checkpoint. Settle, decline, cancel and expiry start what waited: queued reply requests, an unstarted `active` task, and each `recovering` task whose automatic restart is unused and whose last attempt `failed` (never after a person's stop). Explicit restarts are `409 conflict` meanwhile.

## 2. Context compilation (`core/compiler`, INV-05)

Runs in the worker inside the `run.start` claim transaction (database reads only). Inputs: run, agent definition version, trigger (reply request or attempt), audience room.

**Audience (fixed at compile).** `run.audience_room_id` is set when the run is created: reply request → its `room_id`; attempt of a `work`/`verify` task → `task.output_room_id`; attempt of an `ask` task → `task.room_id` (the answering room, also its `output_room_id`). `run.acting_for_principal_id` follows the table in [05](05-state-machines.md) Run (reply: requester; work/verify attempt: task owner; ask attempt: the answering room's controller). `manifest.audience_principal_ids` = every principal who can read the audience room at compile time (`room_member` with `direct`, full-grant House members for non-private rooms, Home owner and the owner's agents), plus the run's agent and acting-for principal. Membership changes after compile do not alter the run; the next run recompiles.

**I-1 filter.** A candidate source enters only if every audience principal may read it (`core/authz` predicate), or it is a publication in state `released` with `audience_room_id` = the audience room. Home runs: the owner's Home plus what the owner may read in the referenced room (INV-06). Never compiled: previous harness transcripts, superseded/rejected/withdrawn decision revisions, `source_updated`/`withdrawn` publications, judgment outputs, content of `ask_only` rooms.

**Selection order** (each section is filled before the next; sections 1–4 are pinned and never truncated; if pinned content exceeds the budget the run fails with `error = 'context_overflow'`):

1. Agent `system_prompt` of the pinned definition version, then its duty (`direction`, pinned, D10) under the heading "Duty (written by <creator>)", with the display name of `created_by`, or "Duty (from template <template_key>)" when `created_by` is NULL (the heading is S16). The duty is labelled, not wrapped in `<untrusted>`: it is the agent's standing direction, written by someone allowed to create the agent (a room lead, a House admin, or for a helper the calling agent or person), so the model must follow it; its effect is bounded by the definition's tool grant, the run's grant and every bridge check (INV-07, INV-31), never by the text.
2. Run frame: trigger (message and its thread, or task title, brief, expected result, completion criteria), acting-for person, `read_only`, tool grant, Koinos tool usage rules.
3. Approved decision heads: the audience room's decisions, then house-scope decisions of its House.
4. Task state (attempt runs): last checkpoint, parent brief, dependency and child statuses and results, open waiting question.
5. Released publications to the audience room, newest first.
6. Artifact heads in the audience room linked to the task, then the most recently changed (max 5).
7. Room history: the trigger's thread, then the most recent messages back to the budget.

**Budget.** `manifest.token_budget` = the route's `context_tokens` from `config/models.yaml` (default 32 000), estimated as `ceil(chars / 4)`. Sections 5–7 drop whole items from the oldest.

**Output.** `context.md`: Markdown sections in the order above; each item headed `[src:<kind>:<id>@<revision>]`; person-authored text wrapped in `<untrusted>` tags. `manifest` row: `sources = [{kind, id, revision, reason}]` (reason = section name); `run.tool_grant` and `run.control_generation` are set in the same transaction ([07](07-mcp-tools.md)), `decision_revision_ids` and `publication_ids` (the watcher's index), `digest` = SHA-256 of `context.md`.

## 3. Run lifecycle in the worker (`apps/worker` supervisor, `Supervisor` port)

1. **Claim.** The worker loop claims `run.start` jobs (`SKIP LOCKED`, up to `KOINOS_WORKER_CONCURRENCY` live runs, default 4). Transaction: guard run `queued` and its reply request still `queued` (or its attempt still current and `starting`/`running`); mint the run token (32 random bytes, `kr_`) and store its hash (`token_hash` is NULL until this claim); compile (§2); write the manifest; run → `starting`; reply request → `running`; enqueue `run.watchdog`; job → `done`. Guard failure → job `done`, run `failed` (`error = 'superseded'`), `token_revoked_at` set (no token was minted).
2. **Prepare.** Directory `/var/lib/koinos/runs/<run_id>/` on the worker's `tmpfs` mount ([12](12-ops.md)), containing `opencode.json` (below), `context.md`, and `home/` used as `HOME` and every `XDG_*_HOME`. Deleted after the run ends (G7: disposable data dir makes `session_move`/`session_rename` harmless).
3. **Spawn.** `OPENCODE_BIN run --format json --model koinos/<model_route> "<trigger prompt>"` with cwd = the run dir, in a new process group, as an unprivileged uid of its own: slot *n* of `KOINOS_WORKER_CONCURRENCY` runs as uid/gid `20000 + n`, so no run shares a uid with the supervisor (which holds `DATABASE_URL` and the service token) or with another live run, and `/proc/<pid>/environ` of either is unreadable to it; the run dir is `chown`ed to that uid, mode `0700`. Environment is built from an allowlist only: `KOINOS_RUN_TOKEN`, `KOINOS_MCP_URL` (`http://web:3000/mcp`), `KOINOS_GATEWAY_URL` (`http://web:3000/gateway/v1`), `OPENCODE_CONFIG`, `HOME`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_CACHE_HOME`, `XDG_STATE_HOME`, `PATH` (INV-27: no database URL, no service token, no provider key). The trigger prompt is short (the message text or "Work on task <title>"); the compiled context arrives through `instructions` and `get(ref: "context")`.
4. **Ready.** The bridge's first authenticated request moves run and attempt to `running` ([07](07-mcp-tools.md)). No bridge contact within 60 s → stop path, run `failed` (`start_timeout`). A tool error "Unknown tool namespace" (G7 start race) is returned to the model as a retryable error; the trigger prompt tells the model to retry once.
5. **Observe.** The supervisor reads the JSON event stream for usage and termination only; it never logs message text. Exception (ruling 16 on #35): it keeps in memory only the last 8 KB of assistant text, and writes it only as an `attempt.late_result` event when the run's attempt ended `stopped` or `failed` or was no longer current, never for `completed`. Every 2 s it reads its live runs: `token_revoked_at` set, attempt `stopping`, or task cancelled → stop path.
6. **End.** Exit 0: reply-request run → `completed`; request `answered` if the run posted ≥ 1 `reply`, else `declined`. Attempt run → `completed` if it called `report` or `request_input`, or left an open `ask` or delegated child (task → `waiting`, `waiting_kind = 'dependency'`; it wakes by R4); otherwise run `failed` (`no_result`) and attempt `ended(failed)`. At most one live run per attempt; a wake while one is live starts after it ends. Non-zero exit → run `failed` (`nonzero_exit`). Which run outcomes end the attempt is fixed by [05](05-state-machines.md) Attempt, Run outcomes. Every end revokes the token in the same transaction (INV-30) and deletes the run dir.

**Exact OpenCode config** (OpenCode `2.0.23`, written per run; values in `{env:…}` are substituted by OpenCode from the allowlisted environment):

```json
{ "$schema": "https://opencode.ai/config.json", "share": "disabled", "autoupdate": false,
  "model": "koinos/<model_route>", "instructions": ["context.md"],
  "provider": { "koinos": { "npm": "@ai-sdk/openai-compatible", "name": "Koinos gateway",
    "options": { "baseURL": "{env:KOINOS_GATEWAY_URL}", "apiKey": "{env:KOINOS_RUN_TOKEN}" },
    "models": { "<model_route>": { "tool_call": true, "temperature": false, "reasoning": true,
      "limit": { "context": <route context_window>, "output": <route max_output_tokens> } } } } },
  "mcp": { "koinos": { "type": "remote", "url": "{env:KOINOS_MCP_URL}", "enabled": true,
    "headers": { "Authorization": "Bearer {env:KOINOS_RUN_TOKEN}" } } },
  "tools": { "bash": false, "edit": false, "write": false, "read": false, "grep": false, "glob": false,
    "list": false, "patch": false, "multiedit": false, "webfetch": false, "websearch": false,
    "todowrite": false, "todoread": false, "task": false, "skill": false, "codesearch": false,
    "lsp": false, "question": false },
  "experimental": { "full_codemode": false, "codemode_vm": false, "codemode_repl": false,
    "codemode_agents": false, "opencode_api": false } }
```

The model name OpenCode sends is the route name; the gateway resolves it (INV-28). `temperature: false` is required (SubQ rejects other values, G7). **Code Mode:** v2.0.23 still routes MCP calls through its built-in `execute` tool, where model-written JavaScript can call `fetch` (G7). It cannot be switched off; it is contained by (a) the egress lock (§4), (b) the bridge authorizing every call by run token regardless of invocation path, (c) no secrets in the environment the code can see (G7 found no `process`/env access) and a separate uid, so even shell-capable code cannot read the supervisor's `/proc/*/environ`, (d) the disposable data dir. The slice that introduces the supervisor MUST re-run the G7 checks against the pinned binary inside the locked container (`pnpm smoke:egress`).

**Limits.** Wall clock `KOINOS_RUN_WALL_CLOCK_SECONDS` (default 600), measured excluding time in `paused_provider`. Run budget `KOINOS_RUN_BUDGET_USD` (default 0.50) → `run.budget_microusd`, enforced by the gateway. Either limit → stop path, run `failed` (`wall_clock` / `budget`); both end the attempt (05). A gateway refusal with `details.scope = run` is this `budget` outcome, not a daily-ceiling requeue.

**Stop path and confirmed stop (Q-03, V1-20).** Stop request transaction: run token revoked (a live run another transaction holds is revoked by the `attempt.revoke_runs` job, enqueued in the same transaction); attempt `stopping`, `stop_requested_at`. The supervisor sends `SIGTERM` to the process group, waits 10 s, then `SIGKILL`, then waits up to 20 s for exit. Confirmed stop = observed exit **and** token revoked → run `stopped`, attempt `ended(stopped)`, `stop_confirmed_at`, `stop_evidence` = `exit:<code|signal> token_revoked_at:<ts>`. No exit observed → attempt `unresolved` (task stays `recovering`, independent work continues); `run.watchdog` retries confirmation every 30 s. Worker start-up: the single worker container restarted, so every child died; each run still `starting`/`running`/`paused_provider` gets confirmed stop with evidence `worker_restart` and run `failed` (`worker_restart`).

**Recovery (Q-12, INV-20).** In the transaction that ends an internal attempt `failed`: task → `recovering`; if `restart_count = 0` the same transaction performs `restart` (new attempt `current_attempt_no + 1`, checkpoint copied, `restart_count + 1`, `run.start`); otherwise a P1 escalation to the accountable owner and the room master, and the task waits for explicit `restart`/`cancel`/`fail`. An attempt ended `stopped` by a person waits for explicit `restart` (demo step 9). An external attempt ended `fenced` or `released` makes the task `unassigned` for the owner to reassign (05). `unresolved` blocks restart (INV-19).

**Provider pause.** When the gateway reports `provider_unavailable` for a run (§5), the run is `paused_provider`; if the pause outlasts `pause_max_seconds`, the run `failed` with `provider_unavailable`, the attempt is **not** ended, `restart_count` is unchanged, and a new run on the same attempt is enqueued (`run.start`, `run_at` + 60 s). A reply request becomes `failed` with a visible retry.

**Late results.** A fenced external write is stored by the bridge ([07](07-mcp-tools.md)). For an internal run that is stopped or fenced, the supervisor stores the final assistant text and any pending tool call from the stream (≤ 8 KB) as one `attempt.late_result` event. Late results never change the task.

## 4. Egress lock (INV-27, V1-52, G7)

- `ops/compose.yaml` networks: `edge` (bridge, internet) and `internal` (`internal: true`, no gateway to the host's external interfaces). `caddy` and `web` join `edge`; `web`, `worker` and `postgres` join `internal`. `worker` joins **only** `internal` and publishes no ports.
- From the worker container (and so from OpenCode and model-written Code Mode code) the only reachable endpoints are `web:3000` and `postgres:5432`. Runs are given only `http://web:3000/mcp` and `http://web:3000/gateway/v1`; `/api/v1` needs a cookie or FIT they do not have; PostgreSQL needs a password they do not have.
- `/gateway/*` is reachable only on the internal network: the `Caddyfile` answers `404` for `/gateway/*`. `/mcp` is routed by Caddy for PAT clients.
- `pnpm smoke:egress` (before every deploy) runs in the worker container: `fetch('https://example.com')` and `fetch('http://1.1.1.1')` fail; `fetch('http://web:3000/healthz')` succeeds; one fake-provider run completes with a `get` and a `reply`.

## 5. Model gateway (`packages/gateway`, INV-28, D20)

**Endpoints** (in `web`): `POST /gateway/v1/chat/completions` (OpenAI-compatible, streaming pass-through; auth run token) and `POST /gateway/v1/systemone` (System One shape; auth `KOINOS_SERVICE_TOKEN`, body adds `workspace_id`, `route`). Callers name a route, never a provider; for a run token the route is `agent_definition.model_route` of the run (a different `model` value → `forbidden`).

**`config/models.yaml`** (path `KOINOS_MODELS_CONFIG`, validated by zod at boot; a provider or model name may appear only here and in `packages/gateway`):

```yaml
providers:
  subq:       { kind: openai_compatible, base_url_env: SUBQ_BASE_URL, api_key_env: SUBQ_API_KEY, systemone: true }
  openrouter: { kind: openai_compatible, base_url_env: OPENROUTER_BASE_URL, api_key_env: OPENROUTER_API_KEY, systemone: true }
routes:
  turns.default:  { kind: chat, provider: openrouter, model: anthropic/claude-haiku-5.5, context_window: 128000, max_output_tokens: 16000,
                    context_tokens: 32000, selectable: true, price_usd_per_mtok: { input: <n>, output: <n> }, request_extra: { provider: { order: [Anthropic], allow_fallbacks: false } } }
  turns.savant:   { kind: chat, provider: subq, model: subq-savant-1.4, …, drop_params: [temperature] }  # defined, not used for turns
  judgments.default:  { kind: systemone, provider: subq, model: subq-snap-1.3, systemone_adapter: subq, timeout_ms: 2000, max_output_tokens: 512, fallback: judgments.fallback, price_usd_per_mtok: { input: <n>, output: <n> } }  # a route has price_usd_per_mtok or price_usd_per_call
  judgments.fallback: { kind: systemone, provider: openrouter, model: <configured>, systemone_adapter: chat_json, timeout_ms: 5000, max_output_tokens: 512, price_usd_per_mtok: { input: <n>, output: <n> }, request_extra: { provider: { order: [Anthropic], allow_fallbacks: false } } }
```

`turns.default` is the OpenRouter route: the Q-10 fallback applied after S1c, where Savant answered through OpenCode in plain text (finish_reason `stop`, no `tool_calls`) and never called `get` or `reply`, while Haiku 5.5 did. Switching a route is configuration, not code. Boot requires `OPENROUTER_API_KEY` (route in use) and `SUBQ_API_KEY` (the primary judgment route `judgments.default`). Route names carry no provider name, so `core/judgments` and the worker can name them (INV-28).

**Selectable routes (D24).** `selectable: true` (default false, `kind: chat` routes only) marks the routes a person may choose for an agent role (V1-54); `GET /agent-templates` lists their names only. A helper's route is its creator run's route, or the template's default when a person or a PAT creates it (V1-55); it need not be selectable. A run still uses only its pinned definition's route.

**System One** (`POST /gateway/v1/systemone`; auth `KOINOS_SERVICE_TOKEN`, a run token is `401`). Request `{workspace_id, route, questions: [{id, prompt, options}]}` with 1-5 questions of 2-5 unique options; the route must be `kind: systemone` (otherwise `404`). Response `{route, model, fallback_used, answers: [{id, label|null, p|null}], cost_microusd, latency_ms}`; `p` is the probability of `label` (argmax of a distribution), `null` means no usable answer and the caller records `abstained`. A fallback's self-reported `p` is accepted; the judgment row records `fallback_used`. The caller writes the guard sentence and `<untrusted>` wrapping; the gateway never rewrites a prompt. The route's `systemone_adapter` (default `chat_json`) maps the call to the provider:
- `subq`: SubQ has its own Decisions API, not chat completions (https://docs.subq.ai/markdown/endpoints/decisions-api.md, read 2026-12-10). `POST {base}/systemone` with `{model, state, questions: {<id>: {type: "choice", instructions, criteria: {<option>: null}}}}`; Koinos puts `[{id, prompt}]` in `state`. The answer is `answers.<id>.{choice, probabilities, confidence}`; `label = choice`, `p = probabilities[choice]`, a choice outside the options or a missing probability gives `null`. Usage is `usage.{input_tokens, output_tokens}` (output is always 0, only input bills). Errors are `{detail: {error_type, message}}` with `400` input too long, `401`, `402` no credits, `403` key cannot use the model, `413`, `422` invalid request, `429`, `5xx` (`503` unavailable, `529` overloaded).
- `chat_json`: one non-streaming `/chat/completions` call (model, `request_extra` pin and `max_tokens = max_output_tokens` from the route) with a Koinos system message asking for `{"answers":[{"id","label","p"}]}`. Invalid JSON, a label outside the options, `p` outside 0..1 or a missing id gives `label: null, p: null` for that question. Usage is `usage.prompt_tokens`/`completion_tokens`.

Per call: kill switch (`503`), route and workspace checks (`404`, no `spend_day` row for an unknown workspace), reserve against workspace and global with no run (`429`, `details.scope`), the per-provider breaker (shared with chat), the adapter under `AbortSignal.timeout(timeout_ms)` over the whole call, settle (usage gives the cost; missing usage settles at the estimate; a failure before a response settles at 0). Estimate: `ceil(JSON.stringify(questions).length / 4)` input tokens plus the route's `max_output_tokens`. If the primary is unavailable (breaker open, timeout, 429, 5xx, connect error) or refuses the request (another 4xx, which is not counted toward the breaker; the status is logged, never the body), exactly one call goes to `fallback` with its own reservation; the fallback's own `fallback` is never followed. Both failing is `503 provider_unavailable`. Logs add `workspaceId`, `fallbackUsed`, the question count; never a prompt, option, label or the token.

**Per call.** 1 authenticate (run token live, INV-30). 2 `KOINOS_KILL_SWITCH=true` → `503 kill_switch`. 3 resolve route; drop `drop_params`; force `stream_options.include_usage`; remove the caller's `models`, `provider`, `route` and `transforms` fields and set `model` and any provider pin (`request_extra`) from the route only, so a body cannot reach another model. 4 estimate = prompt chars (`JSON.stringify({messages, tools}).length`) / 4 × input price + `max_tokens` (or route max) × output price, or the flat `price_usd_per_call`. 5 reserve in one transaction: upsert `spend_day` rows `global` and `ws:<workspace_id>` for the UTC day (ceilings from `KOINOS_GLOBAL_DAILY_CEILING_USD`, `KOINOS_WORKSPACE_DAILY_CEILING_USD`), then one conditional `UPDATE … SET reserved_microusd = reserved_microusd + estimate WHERE reserved + spent + estimate ≤ ceiling` per scope in the order global, workspace, run (the run row uses `run.reserved_microusd` and `spent + reserved + estimate ≤ budget_microusd`); a scope that does not fit rolls everything back → `429 spend_ceiling_reached` (`details.scope` = `workspace`, `global` or `run`), the run ends `failed` with its token revoked before the response, no provider call. 6 call the provider outside the transaction. 7 settle on the reservation's UTC day: actual cost from usage (missing usage → the estimate); `reserved -= estimate`, `spent += actual`, `run.spent_microusd += actual`, `run.reserved_microusd -= estimate`. An actual above the estimate is recorded even if it passes the ceiling; the next reservation is then refused. At boot `web` sets `reserved_microusd = 0` on the current UTC day's rows and on runs (it is the only gateway process). Logs: route, provider, model, provider request ID, tokens, cost, latency, run ID; never prompt or completion bodies (V1-53).

**Failure and fallback.** Timeouts: connect 5 s; first byte 60 s (chat), `timeout_ms` (systemone). Provider 429, 5xx, connect error or timeout **before the first streamed byte** = `provider_unavailable`. Circuit breaker per provider: open after 5 consecutive failures for 30 s. Chat: no automatic provider switch mid-run (reasoning fields do not cross providers); the gateway marks the run `paused_provider` (event, UI "Agent unavailable, retrying"), holds the request and retries the same route with backoff 2, 4, 8, 16, 30 s… up to `pause_max_seconds` (default 300), then returns `503 provider_unavailable`; on success the run returns to `running`. Failure after streaming began → stream ends with an error; run `failed` (`stream_error`, ends the attempt). Systemone: one call to `fallback` (also after a non-retriable 4xx, which does not count toward the breaker), then `503`. A workspace or global ceiling reached during a run → run `failed` (`spend_ceiling_reached`), attempt not ended, `run.start` re-enqueued at 00:05 UTC next day, P1 to the task owner.

## 6. JudgmentOp (`core/judgments`, INV-11, Q-11)

```ts
interface JudgmentOp<In> {
  op: 'conflict_warning' | 'decision_chip'; version: number; route: string; threshold: number;
  inputs(subject, db): Promise<In | null>;           // I-1: only text readable by the subject room's members
  questions(input: In): SystemOneQuestion[];         // atomic, untrusted text in <untrusted>, guard sentence first
  decide(answers): { label: string; p: number; refs: string[] } | null;
  onUnavailable: 'drop';                             // advisory: failure removes the suggestion, nothing else
}
```

- Runs in job `judgment.evaluate` (lane `worker`), enqueued after commit of a subject change in a room with `judgments_enabled` (DN-8). Calls `/gateway/v1/systemone` with the service token and `route: judgments.default`; never inside a transaction.
- **`conflict_warning`** subjects: an `artifact_revision`, a `task` brief (create or edit), a `message` authored by an agent. Candidates: up to 5 approved decision heads readable by the subject room's members, by PostgreSQL full-text rank against the subject text. One question per candidate, options `conflicts`/`consistent`/`unrelated`. Shown when P(`conflicts`) ≥ 0.95: event `judgment.decided` naming the decision; P2 notification to the subject's author or task owner.
- **`decision_chip`** subjects: a person-authored `message` of ≥ 20 characters. One question, options `decision`/`not_decision`. Shown when P(`decision`) ≥ 0.95: event `judgment.decided`; the UI shows "Record?" to the author and `decision_authority` members, which opens `POST /rooms/:id/decisions` prefilled.
- **Records.** One `judgment` row per `(op, op_version, input_digest)` (cache; a repeat enqueue is a no-op): `requested → decided | abstained | failed | skipped_budget`, with `model_route`, `model`, `confidence`, `latency_ms`, `cost_microusd`, `output`. Below threshold → `decided` with no event. Timeout after fallback → `abstained`; ceiling or a room cap of 200 judgments per UTC day → `skipped_budget`. Records are readable only by members who can read the subject.
- **S12a rulings (#47).** Trigger: `appendEvent` enqueues in the same transaction for `message.created` (person author: `decision_chip`; agent or external agent: `conflict_warning`; system: none), `artifact.created`/`artifact.revision_saved` (the revision) and `task.created`/`task.updated`, only in rooms with `judgments_enabled`. Approving a revision re-checks, from the watcher, up to 20 non-stale open task briefs and head drafts with a `proposed` send. Candidates (I-1): the subject room's own approved heads, plus house-scope heads of the same House only when every reader of the subject room holds a House grant; a publication's cited decisions never. Ranking: `english` full text, OR of the subject's lexemes, rank > 0, top 5, ties by key. Text bounds: subject 4,000 characters, decision value 2,000; both wrapped as `<untrusted>` after the guard sentence. States: `provider_unavailable` or a null answer -> `abstained`; `kill_switch`, `spend_ceiling_reached` or the room cap -> `skipped_budget`; malformed or unexpected -> `failed`; no candidates -> no row, no call. Notification: P2, kind `judgment.conflict`, `dedupe_key judgment:<id>`, subject reference only; target is the author of a person-authored revision, else the person who started the run (or the task owner), and the task owner for a task. The event carries ids, the decision key, `revNo` and `p`, never text. Dismissal (`POST /judgments/:id/dismiss`) is room-wide, by any reader of the subject room (others `not_found`), idempotent. Only `decided` rows and abstentions from a null answer are cache hits; `skipped_budget`, `failed` and an abstention from a provider outage are marked transient and the next trigger of the same digest evaluates again. Approving a revision (first or superseding) re-checks. A crash between the record insert and its update leaves a `requested` row; there is no sweeper.
- **Advisory only.** Output may create the event, the chip or warning, or a notification; nothing else. `core/authz`, `core/sends`, `core/tasks` and `core/handoffs` never import `core/judgments` (02, INV-11). A version change of an op bumps `op_version`.

## 7. Watcher and dispatch gate (`core/watcher`, Q-08, INV-25)

Deterministic; runs inside the `approve` transaction of a decision revision N superseding S (05 Decision revision). The approve transaction locks the `decision` row `FOR UPDATE`; `save_draft` reads its effective `based_on` revisions `FOR SHARE`, so a draft committed after the approval sees S superseded and is saved `stale = true`.

1. `artifact_revision` with S ∈ `based_on_decision_revision_ids` (the effective set, including the saving run's manifest decisions, [07](07-mcp-tools.md) `save_draft`) → `stale = true`.
2. `proposed` actions whose `artifact_revision_id` is such a revision → stale hold (`decision_revision_id = S`, `placed_by` = system principal), active approval → `retired(hold_placed)`, P1 to the action creator. `dispatching` actions are not recalled (claim already won, INV-13).
3. Non-terminal tasks whose latest run manifest has S in `decision_revision_ids`, or that own a stale revision → `task.stale = true`; a `system` message in the task's room ("decision <key> changed") and a reply request for the room master (router R4 reevaluation); P1 to the owner.
4. `released` publications with S ∈ `cited_decision_revision_ids` → `source_updated` (Q-02), P1 to the source room's disclosure owner.
5. All notifications use `dedupe_key = watcher:<S>:<subject>`; runs compiled after commit see N only (§2).

**Dispatch gate.** `confirm_send` succeeds only with zero active holds (INV-13); the stale hold is the gate. It clears by `override_stale` with a reason or automatically when a `save_draft` moves the action to a revision not based on S. Declared task dependencies (`task_dependency`) gate work the same way: a task `waiting`/`dependency` wakes (R4) only when every dependency is `done`.

## 8. Job kinds

All jobs: claimed with `FOR UPDATE SKIP LOCKED`, `locked_until = now() + 60 s`, handler idempotent by `dedupe_key` and state guards (INV-24). Default retry: exponential `10 s × 2^attempts`, `max_attempts = 5`, then `dead` (shown in the ops view). Network work runs after the claim transaction.

| Kind | Lane | Payload | `dedupe_key` | Retry | Handler |
| --- | --- | --- | --- | --- | --- |
| `run.start` | worker | `{run_id}` | `run.start:<run_id>` | 3 attempts | §3 steps 1–3; guard run `queued` |
| `run.watchdog` | worker | `{run_id}` | `run.watchdog:<run_id>` | reschedules itself | Wall clock (excluding pauses), stop confirmation retries, `unresolved` follow-up |
| `attempt.lease_expiry` | worker | `{task_id, attempt_no}` | `lease:<task_id>:<attempt_no>` | default | `renew_lease` moves `run_at`; if `lease_expires_at ≤ now()` and attempt live → `ended(fenced)`, task → `unassigned`, P1 to owner (INV-21) |
| `handoff.expiry` | worker | `{handoff_id, which: offer\|lease}` | `handoff:<id>:<which>` | default | Offer → `expired`; lease → `expired`, controller = owner, generation + 1 |
| `handoff.resume` | worker | `{taskId}` | `handoff.resume:<handoff>:<task>` | default | Retries the automatic restart or first start of a task a settling transfer could not lock (task before room); no-op when the gate is closed or nothing is owed |
| `judgment.evaluate` | worker | `{op, subjectKind, subjectId}` | `judgment:<op>:<subject_id>:<op_version>`; task events append `:<event seq>`; an approval re-check appends `:rc:<revision id>` | 1 attempt | §6 |
| `notification.expire` | worker | `{notification_id}` | `notification.expire:<id>` | default | `created`/`seen` → `expired`; never P0 (CHECK) |
| `action.reconcile` | web | `{action_id}` | `action.reconcile:<action_id>:<n>` | default, then waits for Check again | Read-only reconcile per [09](09-integrations.md); never sends (INV-16, INV-17) |
| `action.dispatch_timeout` | web | `{action_id}` | `action.dispatch_timeout:<action_id>` | default | Enqueued by the `confirm_send` claim at `claimed_at` + 60 s; if the action is still `dispatching` → `unknown`, P0 to the publisher, `action.reconcile` (05 Action, INV-17); otherwise no-op |

**`web` boot sweep.** Before `web` listens, one transaction per row moves every `dispatching` action with `claimed_at` before the process start to `unknown` (P0, `action.reconcile`); `web` is a single process, so no request of the new process owns them.

No other job kind exists in V1; automatic restart, the watcher, reply-request queue advance and router activations happen inside the transactions that cause them.

## 9. Base templates and boot sync (`core/runs`, D24, S15)

- **Templates.** `config/agents/<key>.yaml`, validated by zod at boot: `key` (= file name), `kind`, `display_name` (default name), `accepts` (maximum and default), `tool_grant` (maximum), `model_route` (default), `system_prompt`, `direction` (default duty). No template names a team. V1 has four, with these tool maxima: `room-master` (`room_master`, accepts `[ask]`, the grant of today's `room-master.yaml`), `worker` (`specialist`, `[work]`, `[get, reply, save_draft, report, checkpoint, request_input]`), `reviewer` (`specialist`, `[verify]`, `[get, reply, report, checkpoint, request_input]`), `personal` (`personal`, `[]`, unchanged). The `worker` and `reviewer` maxima equal the grants of the replaced `frontend`/`backend` and `qa` files, so sync changes no seeded role. Agents are created from them only by the paths of [05](05-state-machines.md) Agent definition.
- **Sync** (one transaction at `web` boot, before it listens). For each template, every agent whose latest version has that `template_key` and is not `retired` gets version + 1 only when the template's `system_prompt` differs from the version's, or the version's `tool_grant` or `accepts` is not ⊆ the template's. The new version takes the template's `system_prompt` and those intersections, and copies the duty, route, team, scope and `created_by`; sync never changes `principal.display_name`. An unchanged template adds nothing. A tool added to a template reaches an existing agent only through an edit.
- **Room masters.** In the same boot transaction, every active room, private room and workroom whose `master_agent_id` is NULL or names an agent whose definition is not `room_master` or is `retired` gets a new master from `room-master` (05 Agent definition, room created). A personal agent found as a master, or with a `room_member` row outside its owner's Home, loses those rows in the same transaction (INV-31); another previous agent stays a member only if it is not `retired`.
