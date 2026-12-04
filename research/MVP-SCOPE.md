# Proposed Codegeist MVP scope

Demonstrate that a software team can hand off real work across humans and agents, preserve the current project state through a restart, and handle a cross-team conflict without exposing private context. Use one small software workflow with a project room, Frontend and Backend team rooms, a basic private collaboration space, two human participants, a coordinator or team agent, and a personal agent or specialist worker.

## Proposed demo walkthrough

Start in the shared room UI with two people using separate accounts. Each person can send the same agent a message and see who said what. Walk through the steps below from each person's screen, including what each can see, which actions are available, and how they know an action succeeded or is waiting for someone. Run the judge walkthrough entirely through the UI.

1. A lead starts a checkout or authentication task using a Jira issue and a Confluence specification. The lead or Director assigns coordinated work to the relevant teams. A frontend engineer and their agent receive the scoped task. An unsuitable assignment is rejected or queued for review.
2. The frontend agent asks the backend agent for an approved API contract. It receives a permitted answer with provenance. An attempt to read the backing private discussion directly is denied. A native agent subtask is tracked alongside the Jira issue.
3. The API or schema decision changes. A Watcher signals affected work. The compiler loads the current approved decision, with a source and version, before execution. Show a conflicting tool action being held and an authorized owner resolving or overriding the hold with an audit entry.
4. Show a second human taking the wheel under a limited lease on a shared task. At a safe checkpoint, demonstrate the proposed same-session transfer to a recipient who was absent, with history, artifacts and pending work visible within their authorized scope. Live process migration is deferred.
5. Restart an execution with fresh model context and continue from durable state. Produce a reviewable artifact, request human approval for a material action, and reflect the approved change in Jira. A Confluence draft or Bitbucket pull request is optional depending on the final demonstration.

Evidence should include durable two-human collaboration and delegation, a visible permission denial, current rather than superseded state after restart, one real gated action, the session continuity and its attributed authority, and successful authorized Atlassian activity. The fixture can use a narrow dependency and permission model. Exact flow and inclusion of both control and ownership demonstrations depend on the Phase F checkpoint proof and Phase I scope decision.

## Deferred from the Codegeist slice

Advanced organization-wide permission federation, arbitrary external-agent adapters, a broad marketplace or open protocol rollout, complex collaborative document editing, generalized automatic dependency inference, and production-scale multi-tenant operations belong to the broader product roadmap. Bonus integrations are conditional on access and working demo value. [Product vision](PRODUCT-VISION.md) · [Codegeist](CODEGEIST.md)
