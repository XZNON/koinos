# Agent model: how Koinos defines agents and subagents

Research note, 2026-12-11. Decision proposal: issue #84. Archive: the spec and [DECISIONS.md](DECISIONS.md) win once a decision is approved.

## Question

Today agents are fixed specialist types seeded from `config/agents/*.yaml` (V1-15; D07, D10, D16, D18). A person cannot create an agent, and `delegate` can only name an existing agent. Should Koinos agents work like other harnesses, where a subagent is a fresh session whose duty is given at runtime?

## How others do it

All pages fetched 2026-12-11. "Unconfirmed" marks claims seen only in search snippets.

**Claude Code and the Claude Agent SDK** [CC1, CC2, CC3]
- Definitions: Markdown with frontmatter in `.claude/agents/` (project) or `~/.claude/agents/` (user), plugins, `--agents` JSON, or SDK `agents` objects built per request. Only `name` and `description` are required. The body is the system prompt. Other fields: `tools`, `disallowedTools`, `model`, `permissionMode`, `maxTurns`, `mcpServers`, `isolation`.
- Runtime-only agents: `general-purpose` is always present, has every subagent tool, and its duty is just the call's prompt. `fork` inherits the parent's transcript, prompt, tools and model.
- At runtime: the task text, and the model as an alias, which a setting can lock. The prompt and tools come from the definition.
- Context: a fresh window. "The only content you pass from parent to subagent is the Agent tool's prompt string." Only the final message returns.
- Permissions: allow and deny lists. Subagents inherit the parent's permission rules and mode, so a subagent cannot reach bypass unless the parent has it.
- Bounds: nesting up to 3 levels by default, 20 concurrent subagents, `maxTurns`, SDK `maxBudgetUsd` (off by default).
- Claude can write a new agent file; it is hot-reloaded for the next delegation.

**OpenAI Codex CLI** (rust-v0.177.1) [CX1, CX2, CX3]
- Definitions: TOML in `~/.codex/agents/` or `.codex/agents/` with `name`, `description` and `developer_instructions`. Optionally `model` and feature toggles that turn tools off.
- Built-ins: `default`, `worker`, `explorer`. AGENTS.md is guidance, not roles.
- `spawn_agent` takes `message` (a free-text duty), `agent_type`, `model` and `fork_context`. A model set in the file overrides the call's.
- Subagents inherit the parent's sandbox and approval policy; per-agent sandbox settings have no effect.
- Bounds: a concurrent-thread cap and token budgets; depth default 1 (unconfirmed).
- Cloud: one isolated environment per task. The `codex cloud` CLI was removed on 2026-12-02.

**OpenCode** (checked against the v2.0.23 source our worker pins) [OC1–OC4]
- Definitions: config `agents` or Markdown in `.opencode/agents/`. Fields: `system`, `model`, `mode` (primary, subagent or all), `steps`, `permissions`.
- Built-ins: build, plan, general, explore.
- The `subagent` tool (formerly `task`) takes `agent`, `prompt` (free text), an optional `model` and `background`. The child gets a fresh session; the final response comes back.
- Depth default 1. Permission rules `{action, resource glob, allow|ask|deny}`; the parent's rules decide which agents it may launch.
- `steps` caps model steps. There is no cost budget.
- The HTTP API cannot create agents; plugins and config hot reload can.
- Koinos turns this tool off (`task: false`, 08 §3): delegation goes through Koinos `delegate`, so OpenCode's own subagents never run.

**OpenAI Agents SDK** [OA1–OA6]
- Definitions: agents are code. `instructions` may be a function of runtime context.
- Handoff: the new agent takes over with the history, filtered by `input_filter`.
- `as_tool`: the sub-agent gets generated input, not the parent's history, and returns its final output.
- The context object is never sent to the model. The docs say `is_enabled` "does not replace authorization", which belongs in the tool.
- Bounds: `max_turns` 10 by default. No money budget.

**Others, briefly**
- LangGraph [LG1–LG3]: code graphs; `Send` fans out at runtime. The supervisor package is unmaintained; the recommended replacement wraps each subagent as a tool with one query string and a clean context, returning its final message.
- CrewAI [CR1, CR2]: `role`, `goal` and `backstory` in `agents.yaml`. With `allow_delegation` (off by default), the model writes the task and context for a coworker; `max_iter` defaults to 20.
- AutoGen [AG1, AG2]: archived in favour of Microsoft Agent Framework. Agents are code; teams have termination conditions (tokens, messages, timeout).
- Devin [DV1–DV3]: playbooks are system prompts created in the web UI. A coordinator session spawns child sessions, each in its own VM, and sets each child's prompt, skills and ACU limit. Children are auto-approved unless an admin turns that off. The session API scopes `secret_ids` and `knowledge_ids` and caps cost with `max_acu_limit`.

## Common pattern

1. **Two tiers.** Every harness has named, reusable definitions (files, config or UI) **and** a generic worker whose duty is only the runtime prompt: `general-purpose`, OpenCode `general`, Codex `worker` with `message`, `as_tool` input, Devin child sessions.
2. **The model writes the duty, never the authority.** Tools and permissions come from the definition, or are inherited from the parent and capped by it. No system lets a spawn call widen permissions; the SDK docs put authorization in the tool.
3. **Fresh context by default.** A child gets only the prompt and returns only its final message. Inheriting the full context is an opt-in fork.
4. **Bounds** are depth (1 to 3), concurrency, and turns or steps. A money cap per child is rare: SDK `maxBudgetUsd` and Devin `max_acu_limit`.
5. **People create persistent roles**, in files or a UI. Only Claude Code lets the agent write one (a file in the user's own repo). No shared multi-user product lets an agent create a persistent role silently. Devin's child-session approval toggle is the closest control.

## What Koinos already has

- **Session model: already the harness shape.** Every child is a task with its own attempt, a fresh one-shot OpenCode session (DN-17), a compiled context rather than an inherited transcript, the brief as its runtime duty and `report` as its final message. Authority: depth ≤ 2, child grant = requested ∩ caller's ∩ assignee's (INV-07), $0.50 per run and daily ceilings (DN-12). The money bound is stronger than most.
- **What is fixed is identity and creation, not the session.**
  - `delegate` needs an existing agent principal.
  - Agents are created only by the demo seed (`core/demo/setup.ts`) and the personal-agent bootstrap.
  - `POST /rooms` can only attach agents that already exist, so a new standalone workspace has personal agents only and no room master. `rooms.ts` makes the first attached `agent` principal the master, and that can be a personal agent.
  - The Frontend and Backend YAML files differ only in name and team.
  - Suitability is `kind ∈ accepts ∧ team match` (01, 05 Task `accept`).
  - The live use reported the same gap (#83, note 3).

## Mapping onto the invariants

| Invariant | How a runtime role keeps it |
| --- | --- |
| I-1 / INV-05 | Unchanged. The audience is still the task's `output_room_id`, fixed at compile, and acting-for is still the task owner. A role adds no read path. A helper gets `direct` membership in that one room only, removed when the task ends. |
| INV-07 | The helper grant = requested ∩ caller's ∩ base template's. A person-made role's tools are a subset of its template's. The model writes only a name and a duty; code sets kind, tools, route, scope and membership. |
| INV-01 | The duty is text in the prompt, never a role. A model or event never assigns itself authority. |
| Models propose, code checks | Duty text is advisory. Every effect still goes through the bridge's grant and `check`. |
| D05 suitability | Structural, without teams. A role's `accepts` comes from its template (worker: work; reviewer: verify). Suitable = kind ∈ accepts ∧ the agent has `direct` access to the task's room ∧ (team matches when both set one). A helper is suitable by construction. A skills-fit judgment may come later as advisory only (INV-11). |
| One worker per task | Unchanged: a helper is the assignee of one task, with attempts and fencing as today. |
| Depth ≤ 2, Q-06 | A helper task is a child and counts toward depth. New limit: ≤ 3 open helper tasks per parent task or reply request, then a P1 escalation (as INV-08). |
| Spend | Every helper run has the per-run budget. Daily ceilings are unchanged. The route is the caller's (no picking a dearer model). |
| No local models | Unchanged: routes go to the gateway only. A person picks a role's route from an allowlist in `config/models.yaml`. |
| Labelled output | A helper shows as "<name> · helper by <agent>". The duty is shown on the agent card as "Duty written by <creator>". |

## Sources

- CC1 https://code.claude.com/docs/en/sub-agents · CC2 https://code.claude.com/docs/en/agent-sdk/subagents · CC3 https://code.claude.com/docs/en/tools-reference
- CX1 https://learn.chatgpt.com/docs/agent-configuration/subagents.md · CX2 https://github.com/openai/codex/blob/main/codex-rs/core/src/tools/handlers/multi_agents_spec.rs · CX3 https://learn.chatgpt.com/docs/agent-approvals-security
- OC1 https://opencode.ai/docs/agents/ · OC2 https://github.com/anomalyco/opencode/blob/v2.0.23/packages/core/src/tool/plugin/subagent.ts · OC3 https://github.com/anomalyco/opencode/blob/v2.0.23/packages/schema/src/config/agent.ts · OC4 https://github.com/anomalyco/opencode/blob/v2.0.23/packages/protocol/src/groups/agent.ts
- OA1 https://openai.github.io/openai-agents-python/agents/ · OA2 https://openai.github.io/openai-agents-python/handoffs/ · OA3 https://openai.github.io/openai-agents-python/tools/ · OA4 https://openai.github.io/openai-agents-python/running_agents/ · OA5 https://openai.github.io/openai-agents-python/context/ · OA6 https://openai.github.io/openai-agents-python/guardrails/
- LG1 https://docs.langchain.com/oss/python/langgraph/graph-api · LG2 https://docs.langchain.com/oss/python/migrate/langgraph-supervisor · LG3 https://docs.langchain.com/oss/python/langchain/multi-agent/subagents
- CR1 https://docs.crewai.com/en/concepts/agents · CR2 https://docs.crewai.com/en/concepts/collaboration
- AG1 https://github.com/microsoft/autogen · AG2 https://microsoft.github.io/autogen/stable/user-guide/agentchat-user-guide/tutorial/termination.html
- DV1 https://docs.devin.ai/product-guides/creating-playbooks · DV2 https://docs.devin.ai/work-with-devin/advanced-capabilities · DV3 https://docs.devin.ai/api-reference/v1/sessions/create-a-new-devin-session
