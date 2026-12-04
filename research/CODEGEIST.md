# Codegeist 2026

The conversation identifies **Apps for Software Teams** as the proposed track. The submission would use Forge to deliver a small, installable Atlassian experience for Koinos. The longer-term architecture uses provider boundaries for tasks, knowledge, identity, repositories and external agents so the core can also serve organizations using other platforms. [MVP scope](MVP-SCOPE.md)

## Forge and integration candidates

Evaluate a Forge interface using `jira:projectPage` or the preview `global:ui` module, with Forge Remote as a candidate for the Koinos backend and isolated OpenCode workers. Verify authenticated calls in both directions, scopes, installation, residency and data handling, and judge access. Evaluate Forge SQL and a remote PostgreSQL store for Koinos state. Permission-check room subscriptions and notification payloads because the source discussion flagged that Forge Realtime global channels do not inherit source-object permissions.

| Product or capability | Potential use |
| --- | --- |
| Jira | Leading task integration for issues, assignments, dependencies and workflow transitions. Forge trigger delivery was reported to take up to three minutes. The candidate design uses direct writes and confirmed local updates, with reconciliation for external changes. |
| Confluence | Leading knowledge source for approved requirements, specs and decisions, with an authorized publication workflow. |
| Teamwork Graph | Optional enrichment for people, teams, issues, docs, services and dependency relationships. The discussion identified Cypher through GraphQL and Forge early access as items to verify. Koinos can route the demo using its own task and decision relationships. |
| Rovo and Agent Connector | Potential Jira-assignable agents, mentions and Rovo Chat entry points through `rovo:agentConnector` and A2A. Evaluate interacting-user versus dedicated agent execution identities. |
| Atlassian MCP | Potential authorized Koinos tools for context requests, delegation, artifact publication and conflict reporting, exposed through `rovo:mcp`. |
| Bitbucket | Optional execution artifact path for branches, pull requests, reviews and pipeline results. |
| Atlassian Teams and Compass | Team identity and membership, service ownership and dependencies. |
| Jira Service Management and Jira Product Discovery | Incident and escalation workflows, ideas and prioritization. |
| Loom, Goals, Guard, Focus and Talent | Video context, objective alignment, security and identity, strategy, and workforce planning, respectively. |

## Bonus candidates discussed

| Candidate | Proposed qualifying direction |
| --- | --- |
| Best Agents | Expose a qualifying Rovo or assignable agent capability. The Agent Connector is a strong fit if access and deployment work. |
| Best App with Atlassian MCP | Expose Koinos tools through the required Forge module. Consuming existing Atlassian tools alone was reported as insufficient. |
| Best Teamwork Graph Integration | Use graph relationships to improve scoped retrieval, delegation or impact detection. Depends on available access and useful data. |
| Best Marketplace Published App | Publish or submit for Marketplace listing under the applicable rules. Lower priority in the conversation. |

The source discussion reported $1,500 per bonus and eligibility for one grand prize and one bonus prize per submission. It reported a deadline of December 22, 2026 at noon Pacific, equivalent to December 23 at 1:30 a.m. IST, plus an installable Forge app, at least one Atlassian integration and a public YouTube demo under five minutes. The discussion also reported that qualifying reuse of open-source code is allowed with proper licensing and meaningful new functionality. Verify the current rules, dates, manifest requirements, bonus eligibility and installation in Phase H before relying on them. [Codegeist 2026 on Devpost](https://codegeist2026.devpost.com/) · [Teamwork Graph](https://developer.atlassian.com/platform/teamwork-graph/api-reference/overview/) · [OpenCode source](https://github.com/anomalyco/opencode) · [Pi source](https://github.com/earendil-works/pi)
