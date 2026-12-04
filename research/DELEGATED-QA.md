# When agents share responsibility for a QA task

Area G research, December 2, 2026. D05 and D12 cover agent-to-agent delegation and scoped subtasks. D16 and D17 establish shared responsibility, autonomous routine work and when a decision is needed. The QA examples below are proposed applications of those rules. [Decision log](DECISIONS.md)

## Who accepts and who owes the answer?

Give each deliverable one named person or agent responsible for returning it. Give contributors their own visible commitments. The lead can do the work, divide it among people and agents, or ask the requester to change the brief. The lead stays responsible for gathering the result until a replacement accepts. An agent can own the whole deliverable, including coordinating other agents.

| Where the request goes | Who can accept | What the requesting room sees |
| --- | --- | --- |
| Directly to a person or an agent | The named recipient accepts under their own authority. A personal agent may commit its user only with an explicit grant to represent that user. | Who requested the work, who accepted, and whom any agent represented. |
| To a team | A person or room agent authorized to accept this type of work for the team. Check the team’s remit, the recipient’s capabilities, access and availability. | **Offered to QA** until someone accepts. Then **QA accepted · QA lead agent coordinating**. A decline or a question goes back to the requester. |
| From the room master to several contributors | The master assigns each atomic task to one executor. It monitors progress and directs restart or reassignment when a worker stops. | One parent task with the executor and status of each piece. Independent pieces can proceed together. A replacement continues the same piece from saved context. |

Give contributors the question, expected result and any relevant limits. Routine acceptance can happen automatically and appear on the task as a status update. The room supplies its usual team responsibilities and access rules, so the requester can delegate a piece without filling in permissions for each contributor. When a worker uses protected data or tools, Koinos enforces current access for that worker, including on further delegation. A room watcher can flag a poor match or an overdue response.

## When does anyone need to stop?

| Work in this example | Expected experience |
| --- | --- |
| Compare two order counts already supplied, calculate the difference, or draft a summary from them | A person or agent can do this immediately. The task itself needs no special permission. |
| Read the build report in the QA environment and run the team's usual test | Use the worker's existing access. If the result meets the agreed evidence criteria, the QA lead agent can sign off and return it within the agreed audience. |
| The agent needs build 42 but only has build 41 | Ask for the missing build. This is a request for input. Other independent checks can continue. |
| Include a private QA log in a Jira comment visible beyond QA | Draft from the shareable finding now. Obtain clearance for the log before including it, and have the publisher confirm posting under the demo's sending rules. |

In the routine walkthrough, aim for zero human approval prompts from assignment through return of the QA finding. Count requests for missing information separately. This is a proposed acceptance check, and a live measurement is still pending.

## Walkthrough from Checkout to QA and back

1. **Request.** Casey owns the draft Jira comment. The Checkout agent has permission to request QA work and asks, “On build 42, does retrying after a timeout produce just one order?” The brief asks for the tested build, the observed order count and evidence that QA may share with Checkout. Asha owns the Jira issue.
2. **Accept and share.** The QA lead agent accepts for QA. It asks a test agent to run the timeout case and Ben, a QA contributor in this example, to check the order count in the QA environment. Ben’s task could also go to an authorized evidence-reading agent. The test agent can delegate a narrower check only if its assignment permits it. Checkout sees the QA lead’s commitment. QA sees who owes each piece.
3. **Report a blocker.** The test agent discovers it only has build 41. The card shows **Waiting for build 42 · Checkout to supply it**. Checkout gets the specific request. Ben can prepare his check, but the final order count depends on the correct run. When the approved build is available, QA resumes the same assignment. Private QA logs stay in QA. Checkout receives the permitted result or a request for disclosure.
4. **Review the result.** The test agent reports a timeout and retry on build 42. Ben returns the count from the same run. The QA lead checks both refer to that run and returns a versioned result to Checkout. If the count is missing, the lead requests that specific correction. If the evidence shows *two* orders, QA can finish the verification with a failing result. The Checkout card then says **QA found two orders · fix needs attention**. A completed investigation can uncover an unresolved bug.
5. **Act on it.** The named Checkout reviewer, Casey or a separately authorized Checkout agent, accepts the result against the brief or requests a revision. Casey can use the accepted finding to revise the draft. Asha or another current publisher reviews any Jira post for its audience. Ben’s editorial hold, any backup review under D14 and fresh approval after a full session transfer under D15 still apply. The proposed Codegeist demo uses Koinos for these assignments and one confirmed Jira comment for the external write.

Return the update to the originating task and show who has the next action. The requesting room needs a shareable summary, status, build and permitted evidence. The QA room can show its internal discussion and worker details to authorized participants. An offline requester can reopen the task and see what happened without replaying every agent message.

For the first walkthrough, allow an authorized QA agent to accept routine work and return a passing or failing finding when the agreed check has complete, consistent evidence. Allow the designated requesting agent to accept that finding if its review grant covers the check. If two contributors report different counts, the QA lead first checks whether they examined the same run. If the discrepancy persists, it routes the evidence to the named QA reviewer. A change to the expected behavior goes to the requirement owner, and a wider release goes to the disclosure owner. This gives an agent a way to finish routine work autonomously and a specific person or role to ask when the decision exceeds its authority.

## Precedents and trade-offs

- **Lead assignment and peer claims.** Anthropic’s research-agent team observed duplicated effort and gaps when worker briefs were vague. Its separate compiler experiment let peers claim distinct work with task locks and relied heavily on tests for shared feedback. Koinos places the room master in charge of assignment and recovery under D18. [Research-agent engineering report](https://www.anthropic.com/research/multi-agent-research-system) · [Parallel compiler experiment](https://www.anthropic.com/research/building-c-compiler) · [Worker recovery](WORKER-RECOVERY.md)
- **Messages, work and review.** Atlassian documents that a Jira mention can invoke an agent while leaving assignment separate. Its assignment flow exposes task progress and requests for input. GitHub documents an issue assigned to Copilot producing a pull request and a review request. Both support showing a work product and who receives it for review. The Koinos proposal also allows a named agent to review within its grant. [Atlassian agent interactions](https://developer.atlassian.com/platform/forge/remote-agents-in-jira/) · [GitHub issue assignment to Copilot](https://docs.github.com/en/enterprise-cloud@latest/copilot/how-tos/use-copilot-agents/cloud-agent/use-cloud-agent-on-github)
- **Blocked work and revisions.** The Agent2Agent protocol (A2A) distinguishes tasks needing more input from terminal outcomes. An active task can receive follow-up input. A terminal task rejects further messages. If Koinos uses this protocol later, link a new revision attempt to the finished remote task while keeping one user-visible QA assignment and its result history. The native walkthrough can model this using Koinos task records. [A2A specification](https://a2a-protocol.org/latest/specification/)

## What to test before adopting the defaults

Replay a duplicate offer after restart, a worker replacement with a late result, a permission revoked mid-check, and cancellation while one child is still running. Expect one accepted claim per piece, attributed evidence tied to the correct build and assignment attempt, and a clear current owner. Preserve late evidence for authorized review. Only the current assignment can mark the result ready. A cancellation request remains visible until running children report what stopped or already finished.

Compare one QA agent doing the whole check with a QA lead dividing it between two contributors. Record time to a usable answer, duplicate work, missing or mismatched evidence, time blocked and the number of human interventions. These are paper cases and proposed measurements. The open product choice is which routine checks a team agent may accept and sign off under published criteria, and which exceptions need a person.
