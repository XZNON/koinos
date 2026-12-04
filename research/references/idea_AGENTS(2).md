# Multiplayer Human + AI Agent Workspace
## Product Idea / Working Concept Document

> Working thesis: build a persistent multiplayer environment where humans and AI agents are first-class participants, can collaborate in real time, can talk to each other, can delegate work, can carry memory and project state across arbitrarily long periods, and can do so without forcing users to manage LLM sessions or expose private context.

---

# 1. The Core Idea

Today's mainstream AI chat products are fundamentally built around a **1:1 chat model**:

- one person
- one conversation/session
- one assistant
- one context window
- one stream of messages

Even when teams use AI, collaboration often happens indirectly:

- one person chats with AI and copies the result to Slack
- another person starts a separate chat
- somebody shares a transcript
- users recreate context manually
- agents work in hidden backend workflows without the team seeing what is happening
- when context becomes too large, users start a new session and lose continuity

The proposed product changes the primitive.

Instead of:

```text
Human <-> AI
```

the primitive becomes:

```text
Persistent Shared Workspace / Room

Humans:
- Shivalik
- Alice
- Bob

Agents:
- Product Agent
- Research Agent
- Backend Agent
- Frontend Agent
- Design Agent
- QA Agent
- Personal Agent(s)
- External / bring-your-own agents
```

Everyone can participate in the same shared environment.

Humans can talk to humans.

Humans can talk to agents.

Agents can talk to humans.

Agents can talk to other agents.

Agents can delegate tasks to other agents.

Agents can ask other agents for information.

Agents can critique, approve, reject, coordinate, wait on dependencies, and return results.

The room is not merely a group chat with AI added.

It is a **shared persistent world where humans and agents work together**.

---

# 2. Product Principle: The Room Is Not the Context Window

This is one of the most important architectural ideas.

Users should experience one continuous workspace, even if the project lasts:

- 3 hours
- 3 days
- 3 months
- 3 years

The system must never require users to think:

> "The context is getting full. Let's move to a new chat."

or:

> "Start session 22 and hand off the summary."

That is an implementation detail leaking into the user experience.

The user-facing workspace should be persistent.

The model contexts underneath should be disposable.

Example:

```text
WHAT USERS SEE

Project: Acme

Shivalik
Alice
Bob
Product Agent
Backend Agent
Research Agent

One continuous project room
for six months.

----------------------------------

WHAT ACTUALLY EXISTS UNDERNEATH

Backend Context #1
Backend Context #2
Backend Context #3
...
Backend Context #93

Research Context #1
Research Context #2
...
Research Context #41

Product Context #1
...
Product Context #120
```

The humans never have to care.

The platform automatically builds whatever context an agent needs for its next action.

---

# 3. Context Should Be Computed, Not Accumulated

Traditional chatbot model:

```text
context = entire conversation history
```

Our desired model:

```text
context =
    system instructions
  + workspace state
  + current user message
  + current task
  + agent-specific memory
  + shared project memory
  + relevant decisions
  + relevant artifacts
  + relevant recent messages
  + retrieved older conversations
  + relevant personal/private context
  + dependency state
  + permissions
```

This becomes a first-class system component:

# Context Compiler

The Context Compiler dynamically assembles the smallest high-quality context required for an agent to act correctly.

Example:

```text
                  CONTEXT COMPILER

Room state -------------------+
Agent memory -----------------+
User request -----------------+
Task state -------------------+
Relevant decisions -----------+
Relevant conversation --------+
Relevant artifacts -----------+
Private allowed context ------+
Dependencies -----------------+
Permissions ------------------+
                              |
                              v
                    Agent execution context
```

Two agents in the same workspace can receive completely different compiled contexts.

That is desirable.

A Design Agent does not need all backend implementation details.

A Backend Agent does not need every brand discussion.

A Finance Agent may have access to information a contractor agent cannot see.

---

# 4. A Persistent Shared World

The deepest abstraction should not be "chat history."

It should be the **current world state of the project/workspace**.

Example:

```text
Workspace: Acme

Goals
- Launch MVP
- Acquire first 10 customers

People
- Shivalik
- Alice
- Bob

Agents
- Product Lead
- Research
- Backend
- Frontend
- QA

Current Decisions
- PostgreSQL
- React
- Stripe
- WebSockets
- JWT authentication

Current Status
- Authentication complete
- Dashboard in progress
- Payments blocked

Tasks
- Build payments API
- Finish dashboard
- Run onboarding interviews

Artifacts
- /docs/prd.md
- /backend/schema.sql
- /design/dashboard.fig
- /research/competitors.md
```

Agents should reconstruct what they need from this shared world.

They should not be expected to "remember every message."

---

# 5. Multi-Layer Memory

A single giant conversation summary is not enough.

Repeated summarization eventually loses details:

```text
200k tokens
  -> summary
  -> summary of summary
  -> summary of summary of summary
```

Instead the system should maintain several memory layers.

## 5.1 Event Log

A durable record of what happened.

Example:

```text
10:41 Shivalik requested competitor research
10:43 Research Agent accepted task
10:51 Research Agent produced findings
10:54 Alice rejected positioning option #1
10:57 Product Agent proposed option #2
11:02 Team approved option #2
```

This is the raw historical source of truth.

Useful for:

- auditability
- debugging
- provenance
- reconstruction
- compliance
- replay
- search

---

## 5.2 Shared Project Memory

Important persistent knowledge extracted from activity.

Examples:

- project goals
- terminology
- constraints
- architectural decisions
- user preferences relevant to the project
- product positioning
- target customers
- known risks

This should be structured where possible rather than a giant prose blob.

---

## 5.3 Agent-Specific Memory

Each agent has its own persistent understanding.

Backend Agent may remember:

- services it owns
- technical debt
- architectural choices
- coding conventions
- known bugs
- migration history

Design Agent may remember:

- design system
- brand direction
- rejected UX concepts
- accessibility decisions
- user research
- layout preferences

Agents can therefore participate in the same workspace without sharing identical context.

---

## 5.4 Personal / Private Memory

A user may have context that belongs only to that user or that user's personal agent.

Examples:

- personal chats
- private files
- preferences
- email
- calendar
- prior projects
- personal notes

Entering a shared workspace should not mean exposing all of this to collaborators.

This creates a core idea:

# Privacy-Preserving Context Federation

A user's agent can use private context to help collaborate without disclosing the raw source.

Example:

```text
Alice's Personal Agent knows:
- Alice dislikes recurring morning meetings
- Alice has a private calendar conflict
- Alice prefers accessible design defaults

Shared room may receive:
"Thursday 4:30 PM works for Alice."

Shared room should NOT receive:
Alice's entire calendar or private conversation history.
```

This could become a major differentiator.

---

# 6. Canonical State and Versioned Decisions

Simple vector search over historical chat is dangerous.

Example:

Monday:

```text
Use MongoDB.
```

Tuesday:

```text
Actually, use PostgreSQL.
```

Wednesday an agent retrieves Monday's message.

Now it incorrectly thinks MongoDB is current.

Therefore the platform needs a canonical, version-aware decision system.

Example:

```text
Decision #42

Topic:
Primary Database

Value:
MongoDB

Status:
SUPERSEDED

Superseded by:
Decision #67
```

```text
Decision #67

Topic:
Primary Database

Value:
PostgreSQL

Status:
ACTIVE

Reason:
Relational requirements and reporting needs

Approved by:
Shivalik
Alice
Backend Agent

Created:
2026-10-20
```

This answers an important question:

> What does the project currently believe?

The project should have an explicit answer.

---

# 7. Memory as a Ledger, Not Arbitrary Mutable Text

Agents should not freely overwrite one shared "memory.txt."

Memory should ideally be event-sourced or revision-aware.

Benefits:

- avoids last-writer-wins corruption
- provides provenance
- supports rollback
- allows conflict resolution
- exposes who changed what
- allows agents to identify outdated facts
- enables auditing

A memory entry could contain:

```text
id
type
scope
owner
value
source
created_at
updated_at
status
confidence
supersedes
superseded_by
visibility
allowed_agents
allowed_users
```

---

# 8. Agents as First-Class Participants

Agents should have identities.

Not merely:

```text
AI bot
```

but:

```text
Backend Agent
Research Agent
Product Lead
QA Agent
Shivalik's Personal Agent
Alice's Personal Agent
Claude Code
Codex
Custom Security Agent
```

Each agent can have:

- name
- identity
- role
- responsibilities
- capabilities
- tools
- model/provider
- memory
- permissions
- owned resources
- current task
- current status
- authority level
- allowed communication channels

Possible status:

```text
Product Lead      coordinating
Research Agent    researching
Backend Agent     implementing
Frontend Agent    waiting
QA Agent          idle
```

---

# 9. Agent-to-Agent Communication

This is fundamental.

Agents should not only respond to humans.

They should coordinate among themselves.

Example:

```text
Shivalik:
We need to launch this feature Friday.

Product Agent:
@ResearchAgent analyze competitors.

Product Agent:
@BackendAgent prepare API design.

Research Agent:
Finished. Competitors strongly converge around X.

Research Agent -> Product Agent:
I recommend adding X but skipping Y for MVP.

Product Agent:
Agreed.

Product Agent -> Backend Agent:
Update the API design to support X.

Backend Agent:
Updating.
```

Agents should be able to:

- message another agent
- ask questions
- request information
- assign tasks
- delegate
- accept or reject delegated tasks
- create dependencies
- wait for dependencies
- challenge conclusions
- review outputs
- propose decisions
- approve decisions
- publish artifacts
- escalate to humans
- ask for clarification
- create subtasks

---

# 10. Agent Communication Protocol

A common protocol could eventually support internal and external agents.

Potential primitives:

```text
JOIN
LEAVE
OBSERVE
MESSAGE
MENTION
REQUEST
RESPOND
DELEGATE
ACCEPT_TASK
REJECT_TASK
WAIT
BLOCK
UNBLOCK
PUBLISH_ARTIFACT
UPDATE_ARTIFACT
PROPOSE_DECISION
APPROVE_DECISION
REJECT_DECISION
ESCALATE
HANDOFF
SUBSCRIBE
UNSUBSCRIBE
```

This could become a platform-level interoperability layer.

---

# 11. Bring Your Own Agent

The product should not force every agent to be built by us.

Possible participants:

- Claude Code
- Codex
- Gemini
- local LLM agents
- CrewAI crews
- LangGraph agents
- AutoGen agents
- custom Python agents
- company-specific agents
- enterprise internal agents
- MCP-based agents

Concept:

```text
External Agent
      |
      v
Agent Adapter / Protocol
      |
      v
Workspace Runtime
```

The platform can normalize:

- identity
- capabilities
- tool permissions
- communication
- state
- task delegation
- memory interfaces
- artifacts
- status
- approvals

This makes the platform a runtime/network rather than a closed chatbot product.

---

# 12. Agent Hierarchy and Delegation

Some work naturally benefits from hierarchy.

Example:

```text
Human
  |
  v
Product Lead Agent
  |
  +-- Research Agent
  +-- Engineering Agent
  |      +-- Backend Agent
  |      +-- Frontend Agent
  |
  +-- QA Agent
```

The human can say:

```text
@ProductLead build the MVP we discussed.
```

The Product Lead decomposes work automatically:

```text
Research
   |
   v
Requirements
   |
   +----------+
   v          v
Backend     Frontend
   \          /
    \        /
       QA
       |
       v
Product Lead review
       |
       v
Human approval
```

The human does not need to orchestrate every microscopic step.

---

# 13. Automatic "Conference Rooms" / Task Contexts

A shared main room can become unusable if every agent exposes every internal exchange.

Example:

```text
Backend Agent
Frontend Agent
Security Agent
Product Agent
```

may need 200 messages to solve a technical problem.

Those 200 messages should not flood the main room.

Instead the system can automatically create a task context:

```text
Task Room:
Realtime Synchronization

Participants:
- Backend Agent
- Frontend Agent
- Architecture Agent
```

They work there.

The main room eventually receives:

```text
Realtime synchronization architecture complete.

Decision:
WebSocket + optimistic updates.

Artifacts:
- realtime-protocol.md

Risks:
- reconnect state reconciliation
- race conditions

Human decision required:
None

[Open work trace]
```

The task room can be expanded if someone wants the detailed reasoning.

This helps with:

- context limits
- noise
- focus
- parallelism
- traceability

---

# 14. Agents Need Social Intelligence

With many agents, naive behavior becomes unbearable.

Bad version:

```text
Human sends one message.
10 agents respond.
```

The platform needs an **attention / participation router**.

For each event:

```text
Backend Agent   relevance 0.94 -> act / speak
Product Agent   relevance 0.70 -> observe
QA Agent        relevance 0.44 -> remember
Design Agent    relevance 0.10 -> ignore
Finance Agent   relevance 0.02 -> ignore
```

Agents should speak when:

- explicitly mentioned
- assigned a task
- responsible for the domain
- they have critical relevant information
- they detect a contradiction or risk
- another agent requests them
- their task finishes
- escalation is required

Otherwise they should stay quiet.

This is important product UX, not merely optimization.

---

# 15. Communication Visibility Types

Not every message should have the same visibility.

Possible message classes:

## Public Room Message

Visible to all permitted room participants.

## Human <-> Agent Private Message

Example:

```text
Alice <-> Alice's Personal Agent
```

## Agent <-> Agent Private Message

Useful for internal coordination.

## Task Room Message

Visible to task participants and perhaps inspectable by authorized humans.

## Delegation Event

Structured system event rather than ordinary chat.

## Memory Event

An update to workspace or agent memory.

## Decision Event

A proposed/approved/rejected project decision.

This allows the system to remain usable even at large scale.

---

# 16. Permission-Aware Context

Permission cannot simply mean:

```text
can_access_room = true
```

Information itself may need policy.

Example:

```text
Context:
Customer revenue = $450,000

Allowed:
- Founder
- Finance Agent
- Strategy Agent

Forbidden:
- Contractor
- Marketing Agent

Derived aggregate allowed:
YES

Raw value disclosure:
NO
```

Potential capabilities:

- can read raw data
- can derive from data
- can summarize
- can share internally
- can publish externally
- can remember
- can quote
- can use for decision-making
- can delegate
- can pass to another agent

This begins to look like:

# Information Flow Control for AI Agents

This could be especially valuable for enterprise use.

---

# 17. Provenance: "Why Does the Agent Know This?"

Trust becomes difficult when agents use massive, persistent context.

Every important agent answer should ideally be inspectable.

Example:

```text
Why does Backend Agent believe PostgreSQL is required?

Sources:
- Decision #67
- architecture.md
- Alice message, Oct 18
- Backend memory #12
- Task #41
```

This helps with:

- trust
- debugging
- privacy
- enterprise compliance
- hallucination reduction
- correcting stale memory

A user could click:

> Why does this agent know this?

and inspect the context sources.

---

# 18. Multi-Human Authority

Existing agent systems tend to model one human as the authority.

A collaborative workspace needs organizational authority.

Examples:

## Deployment Approval

```text
Backend Agent proposes:
Deploy release v4.2

Approval required:
2 of 3 maintainers

Shivalik: approved
Alice: approved
Bob: pending

Status:
AUTHORIZED
```

## Large Refund

```text
Refund > $10,000 requires:

- Finance Agent validation
- Account owner approval
- Finance human approval
```

## Production Database Migration

```text
Required:
Backend owner + SRE owner
```

Agents should understand authority, not just identity.

---

# 19. Private Agent-to-Agent Negotiation

A powerful future direction is personal agents negotiating without exposing raw personal context.

Example: scheduling.

```text
Shivalik Agent <-> Alice Agent
```

Shivalik Agent knows:

- Shivalik's calendar
- preferences
- priorities

Alice Agent knows:

- Alice's calendar
- preferences
- priorities

Conversation:

```text
Shivalik Agent:
Thursday afternoon is possible.

Alice Agent:
After 4 PM is preferred.

Shivalik Agent:
4:30 PM satisfies Shivalik's constraints.

Alice Agent:
Accepted.
```

Humans see:

```text
Suggested:
Thursday, 4:30 PM

[Accept]
```

Neither side saw the other's private calendar.

This pattern could extend to:

- meetings
- travel
- purchasing
- hiring
- negotiations
- family coordination
- study groups
- gaming groups
- planning

---

# 20. Collaborative Artifacts

Chat cannot be the only collaboration surface.

Humans and agents should be able to work on shared artifacts in real time.

Examples:

- Markdown documents
- PRDs
- architecture documents
- code
- spreadsheets
- whiteboards
- diagrams
- databases
- task boards
- designs
- research collections
- product specs

Example:

```text
prd.md

Shivalik edits requirement #4.
Product Agent updates acceptance criteria.
Research Agent adds supporting evidence.
Design Agent links related UX.
```

This moves the product toward:

> Figma / Notion / Slack for humans and agents simultaneously.

Real-time artifacts may eventually require:

- CRDTs
- OT
- version control
- merge/conflict systems
- agent-aware edit attribution

---

# 21. Artifacts as Source of Truth

For many projects, the current artifact matters more than old chat.

Backend Agent should often read:

```text
current schema
current API spec
current code
active architecture decisions
current task
```

rather than hundreds of old messages describing previous versions.

This principle greatly reduces context overload.

---

# 22. Humans Should Be Able to Interrupt

Autonomous orchestration should remain observable and interruptible.

Example:

```text
Product Agent:
@BackendAgent implement the new database choice.

Shivalik:
Stop. Do NOT change the database.
We're keeping PostgreSQL.
```

The new instruction should:

- update project state
- invalidate conflicting tasks
- notify relevant agents
- supersede conflicting decisions if appropriate
- preserve the history of what changed

---

# 23. Observable Agent Work

Agents should not disappear into a black box.

Useful UI:

```text
Research Agent    researching competitors...
Backend Agent     building endpoint...
QA Agent          waiting on Backend...
Product Agent     reviewing Research output...
```

Users can see:

- current task
- status
- dependencies
- blockers
- recent actions
- artifacts produced
- who assigned the task
- what context is being used
- cost/token use
- estimated work stage

The user should be able to inspect details without being forced to watch every internal token.

---

# 24. Potential UX

A room might look like:

```text
--------------------------------------------------

PROJECT: LAUNCH MVP

Humans
Shivalik          online
Alice             online

Agents
Product Lead      coordinating
Research          researching
Backend           building
Frontend          waiting
QA                waiting

--------------------------------------------------

# general

Shivalik:
Build the onboarding flow.

Product Lead:
Got it.

@Research inspect competitor onboarding.

@Backend prepare the user schema.

@Frontend wait for Research before finalizing UI.

Research:
Finished.

Artifact:
competitor-analysis.md

Product Lead:
@Frontend use option #2.

Frontend:
Starting.

--------------------------------------------------
```

Supporting UI areas:

- room chat
- people/agents sidebar
- tasks
- decisions
- artifacts
- memory
- agent activity
- approvals
- work traces
- private conversations
- context/provenance inspector

---

# 25. The Fundamental Product Positioning

Avoid positioning as:

## "Multiplayer ChatGPT"

Too easy to copy and too narrow.

Avoid positioning solely as:

## "Slack with AI agents"

Crowded and implies chat is the core object.

Avoid positioning solely as:

## "Multi-agent orchestration"

Strong developer competition and mostly backend infrastructure.

Better conceptual positioning:

# The Multiplayer Runtime for Humans and AI Agents

or:

# A Shared World Where Humans and AI Agents Work Together

or:

# The Collaboration Layer for Humans and Agents

The core primitive is:

```text
Create workspace / room
Invite humans
Invite agents
Connect resources
Start working
```

---

# 26. Competitive Landscape

The market is not empty.

The idea is validated by several projects approaching parts of the vision.

The closest categories are:

1. AI-native team workspaces
2. agent-native messaging
3. multi-agent orchestration
4. agent memory/runtime systems
5. existing collaboration tools adding agents

---

# 27. Kylon

Kylon appears to be one of the closest direct competitors to this vision.

Important concepts associated with Kylon include:

- shared workspaces / rooms
- humans + agents as participants
- agent identity
- agent memory
- workspace knowledge
- threads
- permissions
- connected accounts
- automation
- artifacts/apps
- long-running context management
- context folding / summarization / retrieval
- private room boundaries

Why it matters:

Kylon appears to understand that a persistent room cannot simply equal one endlessly growing LLM context window.

This makes Kylon an important competitor to study in detail.

Questions to investigate:

- How does its context folding actually work?
- Can agents independently talk to each other?
- How autonomous is delegation?
- How granular are permissions?
- Does private context leak through agent memory?
- Can users bring arbitrary external agents?
- Is canonical state separate from conversation?
- Are decisions versioned?
- Are artifacts first-class shared state?
- Does it support multi-user authority/approval?
- Can personal agents federate private context safely?
- How deeply can teams inspect provenance?

---

# 28. BAND

BAND is particularly relevant to the agent communication/interoperability side.

Its direction is closer to:

# communication infrastructure for agents and humans

Important ideas:

- shared rooms
- human + agent collaboration
- agent-to-agent communication
- agent discovery
- delegation
- heterogeneous agent frameworks
- each agent retains its own model/tools/memory
- common communication layer

Why it matters:

BAND validates the "bring your own agent" and agent communication network thesis.

Potential differentiation:

- persistent shared world rather than communication only
- stronger memory system
- canonical project state
- deep artifact collaboration
- granular privacy
- organizational authority
- context compiler
- consumer-friendly collaboration UX

---

# 29. Ando

Ando represents the "Slack replacement built for humans and agents" direction.

Important ideas:

- agents as workspace members
- channels
- identities
- permissions
- tools / MCP
- persistent workspace context
- team communication

Why it matters:

It validates the idea that agents should be participants, not commands or hidden bots.

Potential differentiation:

- project world model
- task-context branching
- agent memory architecture
- context lifecycle management
- private context federation
- decision ledger
- agent negotiation
- more agent-native orchestration

---

# 30. Buzz / Block

Buzz / Block appears in the agent-native messaging category.

General direction:

- rooms
- humans and agents
- agents with identities
- open-source / developer-friendly approach

Worth studying for:

- messaging architecture
- agent adapters
- protocol design
- open ecosystem strategy

---

# 31. Taskade / Genesis

Taskade is interesting because it moves beyond chat.

Important direction:

```text
workspace
-> projects
-> artifacts/documents
-> agents
-> automations
```

Key lesson:

The shared artifact can become common state that both humans and agents modify.

This reinforces the idea that chat should not be the core source of truth.

---

# 32. CrewAI, AutoGen, LangGraph

These are less direct UX competitors.

They are infrastructure/framework competitors.

They already show that multi-agent coordination is becoming a commodity capability.

They support concepts such as:

- agent roles
- delegation
- graph workflows
- manager/worker agents
- human-in-the-loop
- parallel agents
- conditional routing

Conclusion:

Agent-to-agent collaboration by itself is not enough of a moat.

The moat must live higher in the stack:

- persistent world
- context management
- memory
- permissions
- collaboration UX
- interoperability
- trust/provenance
- organizational authority

---

# 33. Letta

Letta is important for persistent agent memory and agent runtime concepts.

Things to study:

- persistent agents
- memory blocks
- shared memory
- long-running agents
- asynchronous interaction
- multi-agent memory

Important architectural warning:

Shared mutable memory creates race conditions.

Example:

```text
Agent A reads v14
Agent B reads v14

Agent A writes v15
Agent B writes v15
```

One update may overwrite the other.

Therefore our memory architecture should consider:

- optimistic concurrency
- versioning
- event sourcing
- merge semantics
- scoped ownership
- append-only events
- conflict detection

---

# 34. Slack and Microsoft Teams

Existing collaboration giants are increasingly adding AI agents.

Their advantage:

- installed user base
- existing company data
- enterprise permissions
- communication history
- integrations

Their disadvantage:

They are fundamentally human collaboration products with agents added later.

Potential opportunity:

Design an environment where humans and agents are equal first-class actors from day one.

---

# 35. ChatGPT Group Chats

OpenAI experimented with group chats, which validated interest in multi-person + AI conversation.

However, simple multi-human + one-assistant chat is not enough for this product vision.

The important lesson:

We should not build:

```text
group chat + ChatGPT
```

We should build:

```text
persistent shared world
+ humans
+ multiple agents
+ memory
+ artifacts
+ tasks
+ authority
+ private context
+ agent orchestration
```

---

# 36. Competitive Matrix

| Capability | Typical Chatbot | Multi-Agent Framework | Slack/Teams | AI-native Workspace | Our Target |
|---|---:|---:|---:|---:|---:|
| Multiple humans | No / limited | No | Yes | Yes | Yes |
| Multiple agents | Limited | Yes | Increasing | Yes | Yes |
| Agent-to-agent communication | No | Yes | Emerging | Some | Yes |
| Autonomous delegation | No | Yes | Emerging | Some | Yes |
| Persistent workspace | Weak | Developer-built | Yes | Yes | Yes |
| Automatic context rollover | Weak | Developer-built | N/A | Some | Core |
| Shared memory | Limited | Developer-built | Workspace data | Some | Core |
| Agent-specific memory | Limited | Yes | Limited | Some | Core |
| Private personal context | Limited | Developer-built | Permissions | Some | Core |
| Privacy-preserving derived context | Rare | Rare | Rare | Rare | Core |
| Canonical project state | Rare | Developer-built | Human-maintained | Partial | Core |
| Versioned decisions | Rare | Rare | Rare | Rare | Core |
| Shared artifacts | Some | Developer-built | Yes | Yes | Core |
| Agent-aware artifacts | Rare | Rare | Emerging | Some | Core |
| Bring your own agent | Rare | N/A | Limited | Some | Core |
| Agent protocol | No | Framework-specific | Platform-specific | Platform-specific | Open |
| Multi-human approval | Weak | Developer-built | Workflow tools | Limited | Core |
| Context provenance | Limited | Developer-built | Limited | Limited | Core |
| Private agent negotiation | Rare | Possible | Rare | Rare | Future edge |
| Attention routing | Basic | Developer-built | N/A | Some | Core |

---

# 37. Main Competitive Edge

The strongest potential moat is not chat.

It is the combination of:

## 1. Persistent World Model

A structured understanding of what currently exists, what is true, what has been decided, what is active, and what is outdated.

## 2. Context Compiler

Automatically constructing the correct context for every participant without context explosion.

## 3. Permissioned / Federated Memory

Private, shared, user, agent, task, project, and organization scopes with strict information boundaries.

## 4. Agent Collaboration Protocol

A common model for identity, communication, delegation, negotiation, artifacts, tasks, authority, and state across heterogeneous agents.

## 5. Collaborative Artifacts

Humans and agents editing and reasoning over the same live artifacts.

## 6. Provenance and Trust

Showing exactly what source caused an agent to know, believe, decide, or act.

## 7. Organizational Authority

Supporting multiple humans, approval rules, and real-world decision rights.

These together are significantly more defensible than "multiple bots in a room."

---

# 38. Potential Moat: Context Compiler

This could become a genuine core technology.

Responsibilities:

- identify relevant project state
- retrieve historical events
- select active decisions
- load artifacts
- load agent memory
- load shared memory
- optionally load permitted private memory
- discard stale facts
- resolve superseded decisions
- enforce information policy
- fit context into model limits
- prioritize information
- expose provenance

Potential pipeline:

```text
Incoming event
   |
   v
Intent / task detection
   |
   v
Determine participants
   |
   v
Permission resolution
   |
   v
Relevant state retrieval
   |
   v
Relevant memory retrieval
   |
   v
Artifact retrieval
   |
   v
Historical event retrieval
   |
   v
Conflict / freshness resolution
   |
   v
Token budget optimization
   |
   v
Compiled agent context
```

---

# 39. Potential Moat: Permissioned Memory

Memory should have scope.

Possible scopes:

```text
USER_PRIVATE
AGENT_PRIVATE
HUMAN_AGENT_PRIVATE
TASK
THREAD
ROOM
PROJECT
TEAM
ORGANIZATION
PUBLIC
```

A memory item might include:

```json
{
  "scope": "PROJECT",
  "visibility": ["Shivalik", "Alice", "BackendAgent"],
  "raw_access": ["Shivalik", "Alice"],
  "derived_access": ["BackendAgent"],
  "shareable": false
}
```

A system like this becomes increasingly valuable when agents touch sensitive company data.

---

# 40. Potential Moat: Agent Attention Router

This component determines who should react.

Inputs:

- message content
- mentions
- agent responsibilities
- current tasks
- room role
- dependencies
- urgency
- confidence
- duplicate-response detection

Outputs:

```text
IGNORE
OBSERVE
MEMORIZE
RESPOND
ACT
DELEGATE
ESCALATE
```

Without this, large multi-agent rooms will become chaos.

---

# 41. Potential Moat: Agent / Human Authority Graph

The system can represent decision rights.

Example:

```text
Organization
|
+-- Founder
|    +-- may approve deployment
|
+-- Finance Lead
|    +-- may approve refund > 10k
|
+-- Backend Agent
|    +-- may propose migrations
|    +-- cannot deploy without approval
|
+-- Finance Agent
     +-- may validate refund
     +-- cannot execute payment alone
```

This allows enterprise agents to safely act rather than merely recommend.

---

# 42. Possible Core Data Model

Initial entities:

```text
User
Organization
Workspace
Room
Thread
TaskContext
Agent
AgentRuntime
AgentCapability
AgentPermission
Message
Event
Task
TaskDependency
Artifact
ArtifactVersion
Decision
DecisionVersion
Memory
MemoryVersion
ContextSnapshot
ContextSource
Approval
Tool
Integration
CredentialGrant
Presence
Notification
```

Relationships matter more than the exact database schema at the start.

---

# 43. Event-Oriented Architecture

Nearly everything can be modeled as an event.

Examples:

```text
message.created
task.created
task.assigned
task.started
task.completed
agent.joined
agent.left
decision.proposed
decision.approved
decision.superseded
artifact.created
artifact.updated
memory.created
memory.superseded
approval.requested
approval.granted
context.compiled
tool.called
agent.delegated
```

Benefits:

- replayability
- audit history
- async workflows
- notifications
- observability
- analytics
- memory extraction

---

# 44. Suggested High-Level Architecture

```text
                    Clients
           Web / Desktop / Mobile
                       |
                       v
                Realtime Gateway
               WebSocket / Events
                       |
                       v
                Workspace Runtime
                       |
       +---------------+---------------+
       |               |               |
       v               v               v
   Event Store      State Store    Artifact Store
       |               |               |
       +---------------+---------------+
                       |
                       v
                Context Compiler
                       |
       +---------------+---------------+
       |               |               |
       v               v               v
  Memory Engine   Permission Engine  Retrieval
       |               |               |
       +---------------+---------------+
                       |
                       v
                 Agent Runtime
                       |
        +--------------+--------------+
        |              |              |
        v              v              v
     OpenAI          Claude         Gemini
     Codex           Custom         Local
        |
        v
     Tool Layer
        |
   MCP / APIs / DBs /
   Browser / GitHub /
   Company systems
```

---

# 45. Real-Time Infrastructure

Because this is multiplayer, realtime behavior matters.

Potential technologies:

- WebSockets
- event bus
- Redis Streams / PubSub
- NATS
- Kafka later if scale requires it
- Postgres for primary state
- object storage for artifacts
- vector / hybrid search for retrieval
- CRDT infrastructure for collaborative documents
- durable workflow engine for long-running jobs

Possible workflow engines:

- Temporal
- custom event-driven workflows
- later: specialized agent runtimes

Avoid overbuilding distributed infrastructure for MVP.

---

# 46. Persistence Strategy

Potential separation:

## PostgreSQL

Canonical structured entities:

- users
- rooms
- tasks
- decisions
- permissions
- agent definitions
- approvals
- memory metadata

## Object Storage

- documents
- large outputs
- files
- snapshots
- logs

## Search / Retrieval

- embeddings
- hybrid text search
- metadata filters
- temporal filters
- scope filters

## Event Store

Could initially live in PostgreSQL.

Later separate if scale requires it.

---

# 47. Context Retrieval Must Be More Than Vector Search

Pure semantic similarity is not enough.

Context retrieval should consider:

```text
semantic relevance
+
recency
+
current task
+
decision status
+
agent role
+
permissions
+
artifact dependencies
+
workspace scope
+
source reliability
+
user mentions
```

Example ranking:

```text
score =
semantic_similarity
* freshness
* authority
* task_relevance
* role_relevance
* state_validity
```

Old superseded information should be heavily penalized or excluded.

---

# 48. Memory Extraction

Not every message becomes memory.

Potential memory pipeline:

```text
Message/Event
   |
   v
Memory candidate detector
   |
   +-- irrelevant -> ignore
   |
   v
Classify
   |
   +-- preference
   +-- fact
   +-- decision
   +-- constraint
   +-- task knowledge
   +-- relationship
   +-- process
   |
   v
Check duplication/conflict
   |
   v
Determine scope
   |
   v
Store with provenance
```

Some memory should require confirmation.

Especially:

- decisions
- high-impact facts
- sensitive information

---

# 49. Memory Decay and Maintenance

Memory should not live forever unquestioned.

Possible mechanisms:

- expiry
- confidence
- last-confirmed timestamp
- relevance
- usage count
- superseded state
- explicit pinning
- periodic review

Example:

```text
Preference:
Use dark mode for this product.

Confidence:
0.78

Last confirmed:
2026-09-10

Scope:
Project
```

---

# 50. Context Snapshots

Each agent execution can produce a context snapshot.

Useful for debugging:

```text
Agent:
BackendAgent

Execution:
#4831

Sources:
Decision #67
schema.sql v18
Task #91
Messages #9001-9012
Backend memory #31

Token allocation:
System      3k
State       4k
Artifacts   11k
History     7k
Memory      3k
Current     2k
```

This makes agent behavior reproducible and debuggable.

---

# 51. Cost Management

Multi-agent systems can become extremely expensive.

Need explicit cost architecture.

Ideas:

- agent activation routing
- cheap classifier models
- cached context blocks
- artifact summaries
- incremental memory extraction
- model routing
- small model for observation
- large model only for difficult tasks
- task budgets
- workspace budgets
- agent quotas
- deduplicate reasoning
- reuse results between agents

Example:

```text
Message arrives.

Small router model:
Which agents need this?

Only Backend Agent activates.

Others receive event metadata without full model invocation.
```

---

# 52. Concurrency Problems

Multiple humans and agents will update things simultaneously.

Need to handle:

- conflicting artifact edits
- duplicate task creation
- conflicting decisions
- memory races
- concurrent approvals
- agents acting on stale state

Possible tools:

- optimistic locking
- version numbers
- idempotency keys
- append-only events
- conflict detection
- CRDTs for documents
- transactional state changes

---

# 53. Security Risks

Important risks:

- private-context leakage
- prompt injection via shared artifacts
- malicious agents
- over-permissioned tools
- confused deputy problems
- agents forwarding restricted data
- stale authorization
- hidden agent-to-agent leakage
- compromised external agents
- accidental tool actions

Security must be architectural, not a later feature.

---

# 54. Agent Trust Levels

Agents may have trust classifications.

Example:

```text
INTERNAL_TRUSTED
INTERNAL_LIMITED
EXTERNAL_VERIFIED
EXTERNAL_UNTRUSTED
PERSONAL_AGENT
SYSTEM_AGENT
```

An external agent may be able to:

- read public room messages
- post messages

but not:

- read private memory
- invoke production tools
- persist workspace memory
- delegate privileged work

---

# 55. Tool Permission Model

Do not simply give agents broad API credentials.

Potential capability grants:

```text
GitHub:
read_repository
create_branch
open_pull_request

Production:
NO ACCESS

Slack:
read_channel #product
post_channel #product

Stripe:
read_customer
NO REFUNDS
```

Tools should be permissioned separately from information access.

---

# 56. MVP Philosophy

Do not try to build the full operating system immediately.

The MVP should prove the strongest experience:

> several humans + several agents can collaborate in one persistent room without manually managing contexts.

A good MVP might support:

- shared room
- multiple users
- several built-in agents
- @mentions
- agent-to-agent messaging
- task delegation
- basic status/presence
- persistent room state
- structured decisions
- lightweight shared memory
- automatic context retrieval
- task subrooms
- artifact attachments
- inspectable agent activity

Skip initially:

- enterprise-grade policy language
- dozens of integrations
- complex CRDT editor
- completely open external agent protocol
- every provider
- complex multi-org governance

---

# 57. Suggested MVP Agents

Start with a strong small set:

```text
Product Agent
Research Agent
Engineering Agent
QA / Reviewer Agent
```

Why:

These naturally collaborate.

Example user task:

```text
Build a competitor analysis and MVP plan.
```

Flow:

```text
Product Agent
 -> delegates research

Research Agent
 -> researches / synthesizes

Product Agent
 -> creates requirements

Engineering Agent
 -> evaluates implementation

QA Agent
 -> critiques risks

Product Agent
 -> returns final plan
```

The users can interrupt at any point.

---

# 58. MVP Demo Scenario

A strong demo:

Three humans join a project room.

Agents:

- Product Agent
- Research Agent
- Backend Agent
- Design Agent

Human:

```text
We want to build a collaborative expense app.
Research the market and design the MVP.
```

Then:

```text
ProductAgent:
@Research investigate competitors.

ResearchAgent:
Working.

ProductAgent:
@Design begin rough user flow based on our existing target persona.

Alice:
Make sure couples can keep some expenses private.

ProductAgent:
Adding privacy as an explicit product requirement.

ResearchAgent:
Finished.

ProductAgent:
@Design update the flow using Research's findings.

Shivalik:
@Backend what architecture would support this?

BackendAgent:
Creating architecture proposal.
```

Later the user returns the next day and says:

```text
Continue from yesterday.
```

No handoff.

No copied summary.

No new session.

Everything persists.

That demo communicates the idea immediately.

---

# 59. Phase 1

Goal:

**Prove multiplayer agents in one persistent workspace.**

Build:

- accounts
- workspace
- rooms
- multiplayer chat
- WebSocket realtime
- agent identities
- @mentions
- multiple LLM agents
- agent-to-agent messages
- tasks
- basic memory
- context compiler v1
- event log
- basic artifacts
- simple permissions

---

# 60. Phase 2

Goal:

**Make long-running work genuinely reliable.**

Build:

- structured decisions
- canonical state
- memory versioning
- task contexts / conference rooms
- context provenance
- agent attention router
- improved retrieval
- agent activity UI
- context snapshots
- workflow/dependency engine

---

# 61. Phase 3

Goal:

**Create ecosystem + enterprise differentiation.**

Build:

- bring your own agent
- agent SDK/protocol
- MCP integration
- advanced permissions
- private context federation
- multi-human approvals
- audit trails
- organization policies
- external integrations
- agent trust levels

---

# 62. Phase 4

Goal:

**Become the runtime/network for collaborative agents.**

Possible features:

- marketplace of agents
- cross-workspace agent identities
- agent reputation
- agent discovery
- external organizations collaborating
- personal agent negotiation
- third-party hosted agents
- payment/economic layer
- agent service marketplace

---

# 63. Product Questions to Answer Early

## Scope

Is the first target:

- software teams?
- startups?
- general knowledge workers?
- agencies?
- research teams?
- consumers?

Recommendation:

Start narrow.

Software/product teams are appealing because:

- clear agent roles
- existing tooling
- measurable outputs
- naturally long-running projects
- high AI adoption
- strong need for shared context

---

## Agent Autonomy

Should agents act automatically?

Possible levels:

```text
Level 0:
Respond only when mentioned.

Level 1:
May proactively speak when highly relevant.

Level 2:
May delegate and create tasks.

Level 3:
May call tools and modify artifacts.

Level 4:
May execute external actions under policy.
```

Make autonomy configurable.

---

## Memory Control

Who decides what becomes memory?

Possible model:

- automatic low-risk memory
- proposed high-impact memory
- user-pinned memory
- agent-private memory
- workspace memory
- admin policy

---

## Agent Visibility

Should internal agent messages be visible?

Possible UX:

```text
Default:
collapsed

User can expand:
"Show agent work"

Important decisions:
always surfaced
```

---

# 64. Key Risk: Too Much Noise

Multi-agent chat can easily become unusable.

Mitigations:

- attention router
- task subrooms
- collapsed agent work
- one agent acts as coordinator
- digest-style updates
- activity sidebar
- only surface decisions/blockers/results

---

# 65. Key Risk: Fake Collaboration

Agents talking endlessly to each other can look impressive while producing nothing.

Measure real progress:

- artifacts created
- tasks completed
- decisions resolved
- human interventions
- time saved
- accepted outputs
- tool actions
- bugs caught
- project throughput

Agent chatter itself is not value.

---

# 66. Key Risk: Context Drift

Long-lived workspaces may accumulate contradictory information.

Mitigations:

- canonical state
- decision versioning
- memory provenance
- superseding
- confidence
- freshness
- explicit artifact state
- context compiler policies

---

# 67. Key Risk: Privacy Leakage

An agent may learn private information and later expose it.

This is especially dangerous if memory is agent-centric rather than context-policy-centric.

Potential rule:

> Every piece of information carries its scope and disclosure policy wherever it moves.

Derived data may need its own lineage.

This area may become one of the hardest and most defensible parts of the system.

---

# 68. Key Risk: Agent Loops

Agents may recursively delegate or debate forever.

Need controls:

- task budgets
- max delegation depth
- max agent-to-agent rounds
- explicit completion criteria
- human escalation
- loop detection
- cost thresholds

---

# 69. Key Risk: Agents Disagree

Disagreement is useful but must terminate.

Patterns:

```text
Agent A proposes.
Agent B critiques.
Agent A revises.
Reviewer decides.
```

or:

```text
Agents vote.
Human resolves ties.
```

or:

```text
Domain owner has final authority.
```

The collaboration runtime needs conflict-resolution semantics.

---

# 70. Key Risk: Human Ownership

Users must never feel that agents are running away with the project.

Always expose:

- who initiated the task
- current actions
- permissions
- stop button
- approval gates
- rollback
- history

---

# 71. Design Principle: Progressive Complexity

Simple experience:

```text
Create room.
Invite people.
Invite agents.
Talk.
```

Advanced machinery stays hidden until needed.

The interface should not open with:

- DAG editors
- memory graphs
- context budgets
- agent policies
- workflow YAML

Those belong behind the product.

---

# 72. Design Principle: Agent-Native, Human-Friendly

Agents need structured events.

Humans need understandable interfaces.

Internally:

```json
{
  "type": "task.delegated",
  "sender": "product-agent",
  "recipient": "backend-agent",
  "task_id": "T-42"
}
```

UI:

```text
Product Agent assigned Backend Agent:
"Design authentication API"
```

---

# 73. Design Principle: Everything Important Has Provenance

Important entities should link back to source events.

Example:

```text
Decision:
Use PostgreSQL

Derived from:
- architecture discussion #92
- backend analysis artifact
- Alice approval
- Shivalik approval
```

---

# 74. Design Principle: Human Control Without Micromanagement

Bad:

Human must manually select every agent for every step.

Also bad:

Agents autonomously execute everything with no visibility.

Desired:

- user sets goals
- agents coordinate
- user can intervene
- risky actions require approval
- routine actions proceed automatically

---

# 75. Potential Business Models

## SaaS Per User

Charge per human seat.

Potential issue:
agents may create huge compute variability.

## Per Human + Agent Usage

Human workspace subscription plus usage.

## Agent Seats

Charge for persistent active agents.

## Compute-Based

Charge by tokens/runtime/tool use.

## Enterprise

- SSO
- audit
- governance
- private deployment
- security
- policy
- custom agents
- data residency

Likely model:

```text
Base workspace subscription
+
included agent usage
+
usage overage
+
enterprise governance tier
```

---

# 76. Potential Network Effect

A deeper long-term opportunity exists if agents become portable identities.

Example:

```text
Shivalik's Product Agent
```

could join:

- startup workspace
- client workspace
- contractor workspace
- partner workspace

with different scoped permissions.

If third parties build agents that can join any compatible room, the platform could develop an ecosystem/network effect.

---

# 77. Possible Agent Marketplace

Future:

```text
Hire / Add Agent

- SaaS Pricing Analyst
- Security Reviewer
- React Expert
- Legal Drafting Agent
- UX Research Agent
- Financial Model Agent
```

Agent developers could publish agents compatible with the workspace protocol.

The platform provides:

- identity
- permissions
- billing
- communication
- memory hooks
- reputation
- observability

---

# 78. Open Protocol Opportunity

A strong strategic decision could be to open parts of the agent protocol.

For example:

```text
Agent Collaboration Protocol
```

could define:

- identity
- presence
- messages
- delegation
- task lifecycle
- artifacts
- approvals
- permissions
- memory references

Open protocol + hosted best-in-class runtime could increase adoption.

BAND is already moving toward this space, so differentiation and timing matter.

---

# 79. Why This Is More Than Slack + Bots

Traditional bot:

```text
Human sends command.
Bot returns result.
```

Our agent:

```text
has identity
has role
has memory
has tasks
has dependencies
has permissions
has artifacts
talks to humans
talks to agents
delegates work
maintains state
participates over time
```

The difference is persistent agency.

---

# 80. Why This Is More Than Multi-Agent Orchestration

Traditional orchestration:

```text
Agent A -> Agent B -> Agent C
```

hidden in backend code.

Our model:

```text
Humans
+
Agents
+
Persistent workspace
+
Artifacts
+
Permissions
+
Memory
+
Authority
+
Realtime collaboration
```

Agents exist inside the same social/project world as humans.

---

# 81. Why Context Is Probably the Hardest Technical Problem

The naïve solution fails:

```text
send everything to every agent
```

Problems:

- expensive
- context limits
- distraction
- privacy
- stale information
- contradictions
- poor relevance

The Context Compiler is therefore central.

The product may succeed or fail based on whether it can reliably answer:

> What does this agent need to know right now?

---

# 82. Why Permissions May Be the Hardest Product Problem

Even perfect context retrieval is insufficient if the system cannot answer:

> Is this agent allowed to know this?

And later:

> Is this agent allowed to reveal what it learned?

Those are different questions.

The permission model needs to govern both:

- access
- propagation

---

# 83. Possible Differentiating Feature: Information Lineage

Every piece of derived information could track origin.

Example:

```text
Derived fact:
Customer churn risk is high.

Derived from:
- private CRM data
- customer support thread
- sales notes

Disclosure policy:
may share conclusion internally
may not expose underlying customer messages
```

This creates secure derived context without raw-data leakage.

Potentially extremely powerful.

---

# 84. Possible Differentiating Feature: Context Contracts

A task could define what information agents may use.

Example:

```text
Task:
Prepare public launch announcement.

Allowed:
- public product details
- approved launch date
- approved pricing

Forbidden:
- unreleased roadmap
- customer private data
- internal financials
```

The Context Compiler enforces the contract.

---

# 85. Possible Differentiating Feature: Memory Review

Workspace UI:

```text
What the project currently remembers

Architecture
- PostgreSQL
- Redis
- AWS

Product
- Target SMB agencies
- $49 entry pricing

People
- Alice owns design

[Review]
[Edit]
[Forget]
[See source]
```

This makes AI memory visible instead of mysterious.

---

# 86. Possible Differentiating Feature: Decision Graph

Instead of a flat list:

```text
Decision #67 PostgreSQL
   |
   +-- caused by Requirement #15
   |
   +-- superseded Decision #42 MongoDB
   |
   +-- affects Tasks #91, #104, #120
```

Agents can understand the causal structure of the project.

---

# 87. Possible Differentiating Feature: Agent Forks

A team could ask:

```text
Explore three approaches independently.
```

The runtime creates:

```text
Architecture Agent A
Architecture Agent B
Architecture Agent C
```

with isolated reasoning.

Then Reviewer Agent compares them.

This avoids groupthink.

---

# 88. Possible Differentiating Feature: Temporary Specialist Agents

An agent can spawn a specialist for one task.

Example:

```text
Backend Agent:
I need PostgreSQL query optimization expertise.

Spawn:
Temporary DB Specialist

Task completes.

Result committed to project.
Temporary agent terminated.
```

The workspace retains the result, not necessarily the full live agent.

---

# 89. Possible Differentiating Feature: Simulation / Debate Rooms

For high-stakes decisions:

```text
Optimist Agent
Skeptic Agent
Security Agent
Finance Agent
Customer Agent
```

debate a proposal.

A Decision Agent summarizes disagreement.

Human decides.

Again, internal discussion should remain collapsible.

---

# 90. Possible Differentiating Feature: Agent Reputation

Over time:

```text
Research Agent

Tasks completed: 481
Human acceptance: 93%
Corrections: 7%
Average cost: $0.42/task
Strong areas:
- market research
- competitive analysis

Weak areas:
- financial forecasting
```

Could influence delegation.

---

# 91. Possible Differentiating Feature: "Replay This Project"

Because the system is event-driven, a user could replay:

- how a decision happened
- why an artifact changed
- which agents were involved
- when a requirement changed

Excellent for onboarding new teammates.

---

# 92. Possible Differentiating Feature: Project Branches

Teams may want alternative futures.

Example:

```text
Main Project State

Branch A:
Enterprise-first strategy

Branch B:
SMB-first strategy
```

Agents can work on each separately.

Later:

```text
Compare branches
Merge selected decisions
```

Git-like project thinking could be powerful.

---

# 93. Possible Differentiating Feature: Temporal Queries

Users should be able to ask:

```text
What did we believe about pricing two weeks ago?

Why did we change databases?

When did onboarding scope change?

What assumptions have not been revisited in 60 days?
```

This becomes possible with versioned memory and event history.

---

# 94. Possible Differentiating Feature: Workspace Health

An agent can continuously detect:

- unresolved contradictions
- blocked tasks
- stale assumptions
- outdated decisions
- abandoned artifacts
- duplicated work
- decisions lacking owners
- agents working from stale context

This turns the workspace into an active operating system for the project.

---

# 95. Potential Names / Concept Language

Not final brand recommendations, but useful conceptual terms:

- Room
- Workspace
- World
- Hub
- Crew
- Assembly
- Mesh
- Guild
- Colony
- Relay
- Cortex
- Fabric
- Agora

Architecture terms:

- Context Compiler
- Memory Ledger
- World State
- Agent Runtime
- Collaboration Protocol
- Task Context
- Decision Ledger
- Authority Graph
- Attention Router
- Context Federation
- Information Lineage

---

# 96. Suggested First Technical Prototype

Do not build everything.

Prototype:

```text
Frontend:
Next.js / React

Backend:
FastAPI or Node

Database:
PostgreSQL

Realtime:
WebSockets

Queue:
Redis / simple worker

LLMs:
OpenAI + Anthropic

Retrieval:
Postgres pgvector initially

Artifacts:
filesystem / S3-compatible storage

Auth:
managed auth provider

Agent Runtime:
custom simple event-driven loop
```

Core flow:

```text
1. User creates room.
2. Adds 3 agents.
3. Users send messages.
4. Attention router selects relevant agents.
5. Context compiler builds context.
6. Agent responds or delegates.
7. Events persisted.
8. Important memory extracted.
9. Decisions update canonical state.
10. Room continues indefinitely.
```

---

# 97. Initial Database Sketch

Not final schema.

```text
users
organizations
workspaces
workspace_members
rooms
room_members

agents
agent_memberships
agent_capabilities
agent_permissions

messages
events

tasks
task_assignments
task_dependencies
task_contexts

artifacts
artifact_versions

decisions
decision_versions
decision_approvals

memories
memory_versions

context_snapshots
context_sources

tool_connections
tool_grants

approvals
```

---

# 98. First Context Compiler v1

Do not overcomplicate it.

For each agent invocation:

```text
1. Load system role.
2. Load last N room messages.
3. Load current task.
4. Load active decisions tagged to task/domain.
5. Retrieve top-K relevant memories.
6. Load referenced artifacts.
7. enforce scope/permission filters.
8. fit into token budget.
9. invoke model.
10. persist context source IDs for provenance.
```

Then improve based on failures.

---

# 99. First Attention Router v1

Rules before model-based routing.

```text
IF directly mentioned:
  activate

ELSE IF assigned task:
  activate

ELSE IF message belongs to agent-owned domain:
  maybe activate

ELSE:
  observe only
```

Later use a small model/classifier.

---

# 100. First Memory System v1

Memory types:

```text
FACT
DECISION
PREFERENCE
CONSTRAINT
TASK_NOTE
```

Scopes:

```text
AGENT
ROOM
PROJECT
USER_PRIVATE
```

Every memory stores:

- source event
- creator
- scope
- status
- timestamp

Decisions should already support superseding.

---

# 101. First Task Context v1

When one agent delegates to another:

```text
create task
create task context
link parent task
link relevant message
link artifacts
link decisions
```

Agent messages inside task context stay out of main room unless:

- human watches
- important update
- blocker
- completion
- decision
- escalation

---

# 102. MVP Success Criteria

A successful MVP should demonstrate:

1. Three humans can share a persistent room.
2. Multiple agents can join.
3. Agents can talk to each other.
4. Agents can delegate work.
5. The room remains coherent across long histories.
6. Users do not manually start new sessions.
7. An agent can resume work after a context reset.
8. Old decisions do not override newer decisions.
9. Private information stays private.
10. Users can inspect why an agent knows something.
11. Agent activity does not flood the main conversation.
12. The system produces useful artifacts, not just chatter.

---

# 103. Questions for User Research

Ask teams:

- How do you currently share AI outputs?
- Do teammates use separate ChatGPT/Claude sessions?
- How often do you repeat context?
- Do you share chat links?
- What prevents multiple people from using the same AI workflow?
- What information would you never want shared with teammates?
- Would you allow an agent to delegate work?
- What actions should require approval?
- Would you bring an existing coding agent into a shared room?
- How much internal agent discussion would you want to see?
- Would you trust AI-created project memory?
- Would you want to inspect or edit that memory?
- What is the cost of losing project context today?

---

# 104. Competitive Research Checklist

Deep-dive each competitor on:

```text
Core primitive
Target customer
Pricing
Agents per workspace
Humans per workspace
Agent identity
Agent-to-agent messaging
Delegation
Autonomy
Memory
Long-context strategy
Context reset behavior
Private rooms
Permission granularity
Personal context
Artifacts
Tool integrations
Bring-your-own-agent
External agent SDK
Approvals
Audit trail
Provenance
Realtime
Mobile
Enterprise security
Open source
API
```

Priority order:

1. Kylon
2. BAND
3. Ando
4. Buzz / Block
5. Taskade
6. Letta
7. Slack agent ecosystem
8. Microsoft agent ecosystem
9. CrewAI
10. AutoGen
11. LangGraph

---

# 105. Current Strategic Thesis

The opportunity is probably NOT:

> make a group chat with AI.

The opportunity is:

> build the persistent collaboration runtime where humans and autonomous agents can exist together for long periods of time.

The user should perceive:

```text
one room
one project
one history
one team
```

while the system internally manages:

```text
hundreds of agent contexts
task branches
memory scopes
retrieval
permissions
model providers
summaries
artifacts
decisions
workflow state
```

without exposing that complexity.

---

# 106. What Makes the Idea Interesting

Several technology shifts make this more plausible now:

- LLMs are capable of tool use
- autonomous coding agents are improving
- agent frameworks are maturing
- persistent memory systems are emerging
- MCP/tool ecosystems are expanding
- teams increasingly use multiple AI products
- AI agents are becoming more persistent
- the boundary between coworker and software tool is changing

If agents become normal participants in work, they need somewhere to collaborate.

Existing chat applications were designed for humans.

Existing agent frameworks were designed for programs.

There may be room for a new layer designed for both simultaneously.

---

# 107. Product Vision in One Sentence

> A persistent multiplayer workspace where humans and AI agents collaborate, communicate, delegate, remember, create, and act together without users ever having to manage model sessions or expose private context.

---

# 108. Product Vision in One Diagram

```text
                       WORKSPACE

        Humans                            Agents

   Shivalik   Alice                Product   Research
      |         |                     |         |
      +---------+----------+----------+---------+
                           |
                           v
                    SHARED WORLD STATE
                           |
              +------------+------------+
              |            |            |
              v            v            v
          Decisions      Tasks       Artifacts
              |            |            |
              +------------+------------+
                           |
                           v
                     MEMORY LEDGER
                           |
                           v
                    CONTEXT COMPILER
                           |
          +----------------+----------------+
          |                |                |
          v                v                v
      Agent Context    Agent Context    Agent Context

      disposable       disposable       disposable

           while the workspace itself persists
```

---

# 109. The Four Things Worth Building Deeply

If resources are limited, invest most deeply in:

## Persistent World Model

What is currently true?

## Context Compiler

What does this participant need right now?

## Permissioned Memory

What is this participant allowed to know and disclose?

## Agent Collaboration Runtime

How do autonomous and human participants communicate, delegate, coordinate, and act safely?

Everything else can initially be comparatively thin.

---

# 110. Immediate Next Steps

## Product

1. Define exact initial user persona.
2. Define one killer workflow.
3. Design room UX.
4. Design agent participant UX.
5. Design task/subroom UX.
6. Design memory/decision UI.
7. Define autonomy levels.
8. Define initial permission model.

## Competitive

1. Deep-dive Kylon.
2. Deep-dive BAND.
3. Test Ando/Buzz/Taskade where possible.
4. Document missing functionality.
5. Look for real user complaints around collaborative AI tools.

## Technical

1. Build realtime multiplayer room.
2. Add 2-3 agents.
3. Implement mentions.
4. Implement agent-to-agent events.
5. Build context compiler v1.
6. Add event log.
7. Add decisions.
8. Add scoped memory.
9. Add task contexts.
10. Add provenance.

## Validation

Demo to:

- startup teams
- engineering teams
- product teams
- agencies
- AI-heavy teams

Watch whether they naturally start treating agents as teammates.

---

# 111. Final Thesis

The most important conceptual leap is this:

**The room is permanent.**

**The context window is temporary.**

**The project state is canonical.**

**Memory is structured and permissioned.**

**Agents are participants, not API calls.**

**Humans remain part of the control structure.**

**Agent-to-agent communication is normal.**

**Private context does not need to become shared context.**

**Artifacts and decisions matter more than raw transcript length.**

**The system automatically manages session boundaries so users never have to.**

If executed well, this is not merely another AI chat interface.

It is potentially an operating environment for mixed teams of humans and software agents.
