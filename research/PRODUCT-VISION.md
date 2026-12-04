# Product vision

Koinos is a multipurpose, multiplayer workspace. A room can host an open-ended conversation, a study group, event planning, creative work, or a software project. Participants can begin with conversation and introduce tasks, specialist agents and approvals as the work requires. The software-team scenario is the proposed Codegeist demonstration.

Koinos gives mixed human and agent teams one persistent place to start work, delegate it, act through connected tools, review the results, and continue later. Humans and agents can address one another, request information, coordinate dependencies, and contribute to shared artifacts. People can see why work was routed, what happened, and who can intervene.

## A persistent organizational workspace

People use Koinos through a graphical workspace first. A shared room lets participants see who is present, talk to the same agent, and follow the work together. The harness runs the agent behind this experience.

The workspace represents an organization, its projects, and its houses or team groupings. Project rooms bring leads and a Director agent together. Team rooms and optional subrooms give specialists a place to coordinate. Conversations have their own participants and visibility. Tasks and execution sessions can live inside a room or span authorized rooms. A small fix may need only a task conversation. A large feature may need a dedicated workroom with selected participants and dependencies. Private rooms support one or more other users and selected agents, including temporary groups and personal conversations.

A lead can split authentication work across Frontend and Backend. An FE lead can assign the login UI to an SDE-1 or SDE-2. The engineer and their personal agent receive the relevant, authorized conversation, decisions, specs, contract and artifacts. The agent can ask the Backend agent for an approved answer, collaborate with its engineer, and publish permitted results. The FE lead can review and intervene. Decisions and completion can flow to the project and affected teams while the private discussion remains scoped.

## Agent roles

| Role | Product purpose |
| --- | --- |
| Personal agents | Persistent agents associated with people. They can collaborate, remember scoped work, execute delegated tasks, and act on explicitly granted capabilities. |
| Operational agents | Directors, team agents, autonomous workers, specialists and reviewers associated with organizational work. They can coordinate, delegate, execute, review and wait for dependencies. |
| Daemons | Proposed name for the agreed third class of lightweight system agents. Watchers monitor room context without a user operating a session. Related responsibilities could include routing, compiling context, maintaining memory, scheduling and validating delegation. |

## Context and collaboration

The room outlives a model's context window. The persistent world records what happened and what is currently authoritative across decisions, tasks, artifacts and dependencies. The Context Compiler assembles a bounded, permission-aware view for each execution. Agent and personal memory retain their own scope. A linked source, version and approval record lets a participant inspect why an agent believed a fact or took an action.

A participant can have permission to ask another agent, read approved context directly, or do both. A permitted answer can help a task while the underlying conversation stays private. Watchers maintain continuity across rooms by noticing relevant changes, routing authorized information in either direction, and escalating conflicts. Humans can direct work, interrupt it, temporarily take control under a lease, or receive ownership of an existing session with its permitted history and work state.

Connected issue trackers, documentation, source control and external execution tools bring their data and actions into the workspace. Their own permissions and authority continue to apply. Koinos owns the collaboration experience, context compilation, information flow and coordination of work.

## Longer-term ambition

The original concept includes bring-your-own agents and models, a structured agent communication protocol, private agent negotiation, agent attention and social routing, collaborative artifacts, multi-human approvals, scoped task rooms, richer replay and provenance, and organizational authority across tools and teams. It also records optional directions such as memory review, decision graphs, temporal queries, project branches, simulations, reputation, marketplaces and open protocols. Codegeist exercises a small slice of the platform. [Original idea](references/idea_AGENTS%282%29.md) · [MVP scope](MVP-SCOPE.md)
