# @koinos/gateway

Model gateway pieces (08 §5, INV-28, D20). The only package (with `config/`) that may name a provider or model.

- `src/config.ts`: zod for `config/models.yaml`; boot fails naming a missing key variable, never its value. Prices are required.
- `src/routes.ts`: a run token may use only its pinned `model_route`; anything else is `forbidden` before a provider is contacted.
- `src/openai-compatible.ts`: drops `drop_params`, forces `stream_options.include_usage`, rewrites `model`.
- `src/chat-completions.ts`: streaming pass-through; a failure before the first byte is `provider_unavailable`. Logs route, provider, model, request ID, latency; never bodies or keys.

Pause, circuit breaker, spend reservation and the kill switch are S4. `apps/web/src/routes/gateway.ts` authenticates and mounts it.

Local runs: `config/models.yaml` needs `SUBQ_API_KEY` for agent turns (`turns.default`) and the primary judgment route `judgments.default`, and `OPENROUTER_API_KEY` for the selectable `turns.alt` and `judgments.fallback` (web only; never the worker). `config/models.fake.yaml` routes `turns.default` to the scripted provider of `ops/compose.fake-provider.yaml` (`KOINOS_FAKE_PROVIDER_URL`, `KOINOS_FAKE_PROVIDER_KEY`); see `apps/worker/README.md`.

- `src/call.ts`: one run call: kill switch, route, estimate, reservation (committed), provider, settle. A refusal goes through the `RunOutcomes` port (`outcomes.ts`, implemented in `core`) and ends the run before the HTTP answer.
- `src/spend.ts`: `spend_day` and run-budget SQL: conditional reserve UPDATEs, settle, `setTodayCeiling`, boot sweep. `money.ts`, `estimate.ts`, `usage.ts`: integer micro-USD, the estimate, and the usage tap.

Pause, circuit breaker and the System One endpoint are S4b and S4c. `apps/web/src/routes/gateway.ts` authenticates and mounts it.

## System One

`POST /gateway/v1/systemone` (service token, worker only) answers a batch of multiple-choice questions on a `kind: systemone` route: `runSystemOneCall` in `src/systemone/call.ts` does kill switch, reservation with no run, the shared per-provider breaker, the adapter under `timeout_ms`, settlement and at most one `fallback` call. `adapters/subq.ts` maps SubQ's Decisions API and `adapters/chat-json.ts` any chat-completions provider; a route chooses with `systemone_adapter`. Contract: 08 §5. Live check: `node scripts/probe-systemone.mjs --workspace <id>` against a local `web` (never prints keys).
