# Who takes over the session, and who owns the task?

Design walkthrough, December 2, 2026. This connects area F, rooms and sessions, to area G, task and agent orchestration. D14 and D15 are approved. The grant and assignment rules below are proposals.

## Asha invites Casey to take over

1. **Make the offer.** Asha can offer the session within the handoff authority granted by the room. If she is unavailable, a room lead can make the offer only if room policy gives that lead handoff authority. The recipient sees the scope and can accept or decline. Recheck both people’s permissions when Casey accepts. If Casey needs room membership, route that request to someone who can grant it before showing the draft. If two offers are open, accepting one closes the other at the same checkpoint.
2. **Set an end time for temporary control.** For the walkthrough, try a 30-minute drafting lease starting at acceptance. Show the end time and a **Return control** action. The room can choose a different duration later. At expiry, keep the latest saved draft and Ben’s hold. Control returns to Asha if she is eligible. Otherwise, pause agent instructions until an eligible controller takes over. Casey can continue ordinary work under any independent grants. Microsoft Entra PIM provides a precedent for an eligible person activating a role for a limited period. Thirty minutes is a Koinos trial value. [Microsoft Entra PIM](https://learn.microsoft.com/en-us/entra/id-governance/privileged-identity-management/pim-configure)
3. **Show what full transfer gives each person.** Casey becomes owner and can continue the permitted work. Asha’s current room and publisher grants determine what she can still see and approve. D15 requires a fresh decision from a current publisher for the pending send. The room’s designated permission manager appoints backup reviewers and publishers within their authority. The private source’s disclosure owner decides who may receive its answer. Under D14, a backup who also has publishing permission records the reason for clearing Ben’s hold and confirms sending separately.

## The same people on a Checkout issue

Suppose Jira lists Asha as the engineer responsible for a checkout bug. The Koinos room has one smaller task, **Draft the QA handoff comment**. Asha asks Casey to finish that draft with the room agent. The suggested UI keeps three pieces of information visible on the work they describe.

| On screen | After Casey accepts | What can change it |
| --- | --- | --- |
| On the session | **Casey has control until the displayed end time**, or **Casey owns the session** after full transfer | A permitted lease, return, expiry, revocation or accepted transfer. |
| On the Koinos drafting task | **Casey is drafting** if Casey also accepted the assignment. Until then, show **Offered to Casey** and the existing responsible person. | An explicit assignment of this task. The same offer can list both responsibilities so Casey can accept both together. |
| On the Jira issue | **Assigned to Asha**, as last confirmed by Jira and visible to this viewer | A separate, authorized Jira assignment. A session handoff issues no Jira write. |

Casey saves a revision and requests review. Ben’s hold and the clearance for the Jira audience are still visible. If Ben is away and Asha is the appointed backup as well as publisher, Asha can review Casey’s revision, clear Ben’s hold with a reason, and separately approve the Jira comment once its audience is cleared. The single external write in the proposed demo is the comment. Posting it completes the drafting task once confirmed. The Jira issue continues through its own workflow.

### Why Jira assignment needs its own decision

Jira Cloud provides a dedicated assignment operation. It checks the acting user’s project browsing and assignment permissions and applicable issue security. In a company-managed permission scheme, Jira also distinguishes people who can assign work from people eligible to receive it. Some projects grant issue visibility to the current assignee. In that configuration, changing the assignee can change who sees existing issue content as well as who is responsible for the work. A Koinos handoff gives the team no basis to assume it intended that audience change. [Jira assignment API](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-issueidorkey-assignee-put) · [Work item permissions](https://support.atlassian.com/jira-cloud-administration/docs/work-item-permissions/) · [Assignee-based visibility](https://support.atlassian.com/jira/kb/restrict-users-to-only-see-their-assigned-work-items-in-jira-cloud/)

### Paper checks for area G

- **Casey accepts control and declines the task.** The session shows Casey as controller. The drafting task stays with Asha, who can make another offer. If Casey accepts the task but releases control, Casey still owes the draft and can request control again when needed.
- **The agent needs QA to verify the fix.** It can offer a scoped verification task to an eligible QA participant if its delegation grant permits. The QA lead handles an unavailable reviewer or a task outside the team’s responsibility. The drafting task shows the outstanding dependency, and the worker sees only the question and evidence cleared for QA.
- **Jira becomes unavailable or someone reassigns the issue in Jira.** Keep authorized Koinos edits and the last confirmed Jira state with its time, if the viewer’s current access permits displaying it. Hold any external write pending current checks. On recovery, read Jira as the acting user. If assignment or visibility changed, refresh the preview and recheck audience clearance. Never replay an inferred assignment from the session handoff.

The follow-up paper walkthrough covers a QA lead agent accepting for a team, splitting the checks among people or agents, reporting a blocker and returning evidence for review. [Delegated QA](DELEGATED-QA.md) · [Research roadmap](RESEARCH-ROADMAP.md) · [Codegeist feasibility](CODEGEIST-HANDOFF-FEASIBILITY.md)
