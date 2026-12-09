# G7 first pass: OpenCode on SubQ with a single Koinos MCP bridge

December 9, 2026. Run from a Windows laptop in India against `api.subq.ai`. OpenCode v2.0.23 (installed build), run with `--standalone` and isolated `XDG_*` directories so no user configuration applied. The bridge is a stub (`mcp_bridge_stub.js`) that serves `get`, `reply` and `delegate` and logs every call. Configuration: `opencode.json`. API probe: `subq_probe.py <keyfile> <outdir>`.

## SubQ chat model (Savant 1.4, `/v1/chat/completions`)

| Capability Koinos needs | Result |
| --- | --- |
| Tool calling, `tool_choice` auto, required and named | Works. Correct tool and arguments each time. |
| Tool result round trip (multi-step turn) | Works. Encrypted `reasoning` field round-trips when the assistant message is sent back. |
| Parallel tool calls | Works. Two calls in one response. |
| Streaming, text and tool-call deltas, usage in the final chunk | Works. Time to first byte about 0.6–0.8 s. |
| Structured output (`json_schema`, strict) | Works. Slower (about 9 s). Needed only for the fallback turn path. |
| `reasoning_effort` | Accepted. |
| `max_tokens`, `max_completion_tokens` | Accepted. |
| `temperature` other than 1 | **Rejected with HTTP 400.** Configure the model with `"temperature": false` so OpenCode never sends it. |
| Latency, simple calls | About 1 s for most calls; some 4–10 s. |
| Models listed | `subq-savant-1.4`, `subq-savant-latest`, `subq-snap-1.1` to `1.3`, `subq-snap-latest`, `subq-snap-preview`. |

## SubQ decision model (Snap, `/v1/systemone`)

Snap 1.2 and the new 1.3 both answered a conflict question correctly (P(conflicts) = 0.9997) in about 2 s. Questions are an object keyed by ID; `criteria` is an object of option → definition.

## OpenCode turn through the bridge

| Check | Result |
| --- | --- |
| OpenCode drives Savant through `@ai-sdk/openai-compatible` | Works. |
| Built-in tools off | `shell`, `edit`, `read`, `grep`, `glob`, `list`, `webfetch`, `websearch`, `todo*`, `subagent`, `skill`, `codesearch`, `lsp`, `question` all denied by configuration. |
| Bridge receives calls | `get`, then `reply`, with the OpenCode session ID in `_meta`. Usable for run mapping and `(run_id, tool_call_seq)` keys. |
| Wall time for one cold turn (process start, MCP start, 4 model steps) | About 7 s. |
| **Code Mode** | **v2 calls MCP tools only through a built-in `execute` tool in which the model writes JavaScript (`await tools.koinos.get(...)`).** Per-server `codemode: false` and the `experimental.*codemode*` flags did not turn it off in v2.0.23. |
| What model-written code can reach | No `process`, `require`, `globalThis` or environment variables. **`fetch` works: `https://example.com` returned 200.** Also exposes `tools.opencode.session_rename`, `session_move`, `models`, `list_mcp_resources` and `read_mcp_resource`. |
| Startup race | Once, the first `execute` call failed with "Unknown tool namespace 'koinos'" because the MCP server had not finished connecting; the model retried successfully. |

## Consequences for the build

1. Container egress restricted to the model gateway and the Koinos API is **mandatory**. Without it, model-written code can reach any host. It was already in the design (07 §3.2, 03 §5); it is now load-bearing.
2. One disposable OpenCode data directory per worker container makes `session_move` and `session_rename` harmless.
3. Keep a warm OpenCode process with the bridge connected before the first prompt, and treat "Unknown tool namespace" as a retryable start error.
4. The bridge authorizes every call regardless of how the harness invokes it; Code Mode changes nothing there.
5. Open: whether pinned v1.19.6 avoids Code Mode. Not tested; v2.0.23 plus egress lock is the working path.
