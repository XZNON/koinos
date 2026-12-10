# @koinos/mcp

The Koinos MCP bridge (07): `handleMcpRequest` serves one stateless Streamable HTTP request (JSON responses) for a run authenticated by its `kr_` token; `apps/web` mounts it at `POST /mcp`.

- `src/bearer.ts`: `Authorization: Bearer kr_...` looked up through `core` on every request. Anything else (missing, unknown, revoked, ended, `kp_`) is a 401 before JSON-RPC.
- `src/server.ts`: first authenticated request moves the run `starting -> running`; `tools/list` is the implemented tools intersected with `run.tool_grant`; a call outside it is `forbidden` (INV-07).
- `src/tools/`: append-only registry; `get` (reads only manifest sources, else `not_found`), `reply`, `save_draft` and `propose_send`. Logic lives in `core/runs/bridge.ts` and `core/sends/bridge.ts`. The send tools propose only: no tool approves or confirms (INV-12). They write to the run's audience room, store the run as the revision's author, and fail `stale_generation` when the control generation moved (INV-22).
- `src/limits.ts`: 60 calls a minute per run, 64 KB inputs. Idempotency key is `run:<run_id>:<JSON-RPC id>` (INV-24).
- Logs carry tool, principal, run, latency and outcome only.

Tests: `packages/mcp/test/*.int.test.ts` (real Postgres, in-process web).
