# Koinos user guide

Koinos is a shared workspace where people and AI agents work together in rooms. Agents propose. People approve. Nothing is sent to Jira until a person with the publisher role approves the exact text.

This guide says what each feature does, how to use it, what you can do with it, and its limits. Screen and button names are the ones in the app today.

| File | Covers |
| --- | --- |
| [01-getting-started.md](01-getting-started.md) | Workspace, Houses, rooms, Home, navigation, quick jump, focus mode, Help and tour |
| [02-chat-and-agents.md](02-chat-and-agents.md) | Chat, @mentions, reply chips, Why?, the Activity row, agents, roles, helpers, tools |
| [03-tasks.md](03-tasks.md) | Tasks, assignment, attempts, delegation, direct task, Jira link |
| [04-drafts-and-sending.md](04-drafts-and-sending.md) | Drafts, the send card, holds, approvals, sending to Jira, unknown outcomes |
| [05-decisions-and-releases.md](05-decisions-and-releases.md) | Decisions, stale work, releases between rooms, advisory judgments |
| [06-control-and-inbox.md](06-control-and-inbox.md) | Control leases, transfers, inbox priorities |
| [07-agent-spaces.md](07-agent-spaces.md) | Agents proposing Houses and rooms, the Ask/Allow setting, the Spaces panel |
| [08-external-agents-mcp.md](08-external-agents-mcp.md) | Personal access tokens, Claude Code over MCP, the tools, leases |
| [09-admin-and-demo.md](09-admin-and-demo.md) | Admin screen, invitations, Houses and grants, Ops, demo mode, Settings |
| [10-models-and-safety.md](10-models-and-safety.md) | Models, budgets, safety rules |

Other documents:

- [../JUDGES.md](../JUDGES.md): install, first open and a 10-minute tour for Codegeist judges.
- [../llms-full.md](../llms-full.md): the whole guide in one terse file for LLMs. [../../llms.txt](../../llms.txt) is the index.
- [../legal/PRIVACY.md](../legal/PRIVACY.md) and [../legal/TERMS.md](../legal/TERMS.md).
- [../spec/README.md](../spec/README.md): the build spec, for developers.

Support: <https://github.com/XZNON/koinos/issues>

## Two ways to open Koinos

- **In Jira.** Koinos is a Jira global page (a Forge app). Open Jira, then Apps, then Koinos. You are signed in by your Atlassian account. Jira issue summaries and status show on tasks, and you can confirm a send to Jira.
- **Standalone.** Open the Koinos web address and sign in with email and password at `/login`. You get an account through an invitation link from an admin. Standalone shows the Jira issue key and an Open in Jira link only, and "Confirm in Jira" opens the Koinos page in Jira. Koinos works without Jira.

The two share the same screens. Where they differ, the guide says so.
