# @koinos/mcp

The Koinos MCP bridge (07): `handleMcpRequest` serves one stateless Streamable HTTP request (JSON responses) for a run authenticated by its `kr_` token; `apps/web` mounts it at `POST /mcp`.

- `src/bearer.ts`: `Authorization: Bearer kr_...` looked up through `core` on every request. Anything else (missing, unknown, revoked, ended, `kp_`) is a 401 before JSON-RPC.
- `src/server.ts`: first authenticated request moves the run `starting -> running`; `tools/list` is the implemented tools intersected with `run.tool_grant`; a call outside it is `forbidden` (INV-07).
- `src/tools/`: append-only registry; `get` (reads only manifest sources, else `not_found`) and `reply` (logic in `core/runs/bridge.ts`), `delegate` and `report` (S5b, logic in `core/tasks/delegate.ts`: child grant = requested ∩ caller ∩ assignee, depth 3 is `limit_exceeded` with one P1, `report` of a non-current attempt is `fenced`). `save_draft` and `propose_send` (S6c, `core/sends/bridge.ts`) only propose: no tool approves or confirms (INV-12); they write to the run's audience room and fail `stale_generation` when the control generation moved.
- `src/limits.ts`: 60 calls a minute per run, 64 KB inputs. Idempotency key is `run:<run_id>:<JSON-RPC id>` (INV-24).
- Logs carry tool, principal, run, latency and outcome only.

Tests: `packages/mcp/test/*.int.test.ts` (real Postgres, in-process web).

- `checkpoint` (S7a): `tools/checkpoint.ts` over `bridgeCheckpoint`, fenced and merged; the `fenced` late result of a bridge write is S7b.

Personal access tokens (S11a): `kp_` bearers resolve in `src/bearer.ts` to `{kind:"pat"}` or `{kind:"run"}`; a PAT is served by `src/pat/server.ts` with its own append-only registry `src/pat/tools/` (`get`, `reply`; strict inputs, no principal field, mutating tools take `command_key`). 120 calls a minute per PAT, 64 KB inputs, logs carry tool, agent principal, pat id, latency and outcome only. The run `Tool` interface is unchanged. `get` serves `rooms`, `tasks:mine`, `inbox`, `room:<id>[/messages|/tasks]`, `message:`, `thread:`, `task:`, `artifact:[@rev]`, `decision:` and `publication:`, each through the person's own HTTP reader (a publication: source-room readers in any state, audience-room readers once released).

Work lease (S11b): `claim_task`, `renew_lease`, `release_task`, `checkpoint`, `report` and `request_input` join the PAT registry (`src/pat/tools/attempts.ts`; each takes `task_id`, `attempt_no`, `command_key`). The call time is `new Date()` per request and is the only clock the lease compares against. A write at or after `lease_expires_at` is `fenced` and kept as late-result evidence; an attempt the PAT does not hold is `forbidden` with no evidence. Not done: `startWebApp` has no `clock` option, so HTTP tests cannot move time; lease timing is proved against core functions with explicit `now`.
