# Koinos for Codegeist judges

Koinos is a multiplayer workspace where people and AI agents work together in shared rooms. Agents propose; a person approves the exact text before anything is posted to Jira. This page gets you from install to a full tour in about 10 minutes.

- Hosted app: <https://koinos.xznon.online> (the Jira app calls it as a Forge Remote)
- Install link: `<install link from the Devpost submission>`
- Support: <https://github.com/XZNON/koinos/issues>
- Privacy and terms: [legal/PRIVACY.md](legal/PRIVACY.md) and [legal/TERMS.md](legal/TERMS.md)
- Full user guide: [guide/README.md](guide/README.md)

## 1. Install

1. Open the install link from the Devpost submission. Sign in to Atlassian if asked.
2. Choose your own Jira Cloud site and confirm the install. Installing normally needs Jira site admin rights.
3. The app asks for these Jira permissions: read and write Jira work (to read issue summaries and post comments), and read Jira user (to get your display name). Accept them.
4. Open your Jira site, then **Apps** in the top bar, then **Koinos**.

## 2. What happens on first open

- Koinos creates one workspace for your Jira site, named after the site address.
- The first person who opens Koinos on that site becomes the **workspace admin**. Koinos reads your display name from Jira. If Jira does not answer, Koinos shows an error and creates nothing; open it again.
- Every later person who opens Koinos on the same site gets their own account and **Home** automatically, and is **not** an admin. They see no rooms yet.
- You land on **Home**: your private room with your personal agent. With no Houses it says "No rooms yet. An admin can invite you to a House." You are the admin, so you create one in the tour below.
- A Welcome card offers **Start the tour** (8 short steps) and **Hide welcome**.

If you reinstall within 30 days of removing the app, the same workspace comes back. After 30 days the removed install stays removed.

## 3. Invite teammates

Teammates must have access to the same Jira site and the app installed (it is per site).

1. Each teammate opens **Apps**, then **Koinos** once. This creates their account.
2. You open **Admin**, then **Houses**. Under your House choose **Grants**.
3. In **Person** choose the teammate. They appear there only after they opened Koinos once.
4. Choose **Level**: **Full** (all shared rooms, including later ones) or **Explicit** (only rooms they are named in). Tick **House admin** if wanted. Choose **Set grant**.
5. They now see the House and its rooms in their left navigation. For a room-specific role, open the room, **Members** tab, **Edit roles**.

Invitation links (Admin, People, **Invite**) are for standalone sign-in with email and password at the hosted web address. You do not need them for judging in Jira.

## 4. Fastest start: the seeded demo (do this first)

Do this **before you create any House**. The **Demo** tab in **Admin** shows to a workspace admin only while the workspace has no Houses; creating any House hides it for good.

1. Open **Admin** → **Demo**.
2. Enter a **Jira issue key** from your site, click **Review setup**, then **Set up demo**. This cannot be undone.
3. It creates the House "Checkout" with rooms Frontend, Backend (private) and QA, and simulated people **Ben** and **Casey**. Use the persona switcher in the header to act as them. An amber bar shows who you act as; sending to Jira is off while you act as a persona.

If you prefer to build your own spaces, skip this and follow the tour. See [guide/09-admin-and-demo.md](guide/09-admin-and-demo.md).

## 5. The 10-minute tour

You need one Jira issue key you can comment on, for example `CKO-1`. Agents answer through a hosted model; an answer normally takes seconds. If a chip shows "Agent unavailable, retrying", wait; if "Paused", the operator limit is on (see section 7).

**Minute 1: Home and the personal agent**
1. In **Home**, type "What can you do here?" and press **Enter**.
2. Expected: a chip under your message goes Queued, then Answering…, then Answered, and the answer appears under your message with an **Agent** label. Choose **Why?** to see its sources.
3. Press Ctrl+K (Cmd+K on Mac), type "help", press Enter. Expected: Help opens.

**Minutes 2 to 3: House, room, roles**
1. **Admin**, tab **Houses**. Under **House name** type "Checkout", then **Create House**.
2. Open the House link. Under **Room name** type "Frontend" and **Create room**. Open it from the left navigation.
3. Expected: a room with a chat, a side panel with tabs **Tasks**, **Drafts**, **Decisions**, **Releases**, **Members**, **Audit**, **Spaces**, and a room master agent.
4. **Members** tab, your row, **Edit roles**: tick **Publisher**, **Editor**, **Decision authority** and **Disclosure owner**. Expected: the badges show on your row. Roles start empty, so this step is required for approvals, holds and decisions.
5. Choose **Add agent**. Template **Worker**, **Name** "Builder", **What is this agent for?** "Draft short Jira comments". **Create agent**. Expected: Builder appears under Agents with an **Agent** label.

**Minutes 4 to 5: Ask agents, tasks**
1. In the chat type `@` and pick the room master, then a question: "Summarise this room's purpose." Send. Expected: a reply chip, then an answer in a thread under your message.
2. **Tasks** tab, **New task**. **Title** "Write the release note", **Kind** Work, **Brief** "One short paragraph", **Expected result** "A paragraph", **Assignee** Builder. **Create task**.
3. Expected: the task shows on the board; open it. The page shows owner, assignee, attempts and, when done, the result.
4. Try **New helper…** in the Assignee list for a one-off helper agent, shown as "<name> · helper by <you>".

**Minutes 6 to 7: Draft, approval, send to Jira**
1. **Drafts** tab, **New draft**. **Draft title** "Release note", **Draft text** "Checkout retry rule shipped.", **Create draft**.
2. In the draft, **Jira issue** your key, **Propose send**.
3. Expected: the **send card** shows the target issue, "Everyone who can see <key>", the revision and an **Approve** button.
4. Edit the text and **Save revision**. Expected: the approval is retired if you had approved. Choose **Approve**, then **Confirm send**.
5. Expected: "Sending…", then "Posted · open in Jira". Open the issue in Jira: the comment is there, posted as you.
6. Optional: under **Place hold** type a **Reason** and place it (needs the Editor role). Expected: Approve is disabled with the reason; **Mark ready** clears it.

**Minute 8: Decisions and control**
1. **Decisions** tab, **Record decision**. **Decision key** `retry-rule`, **Decision value** "Retry at most 3 times", **Why** "Keeps checkout fast". **Propose decision**, then **Approve**.
2. Expected: `retry-rule` v1 shows as the head. Work based on an older version would get a `Stale` badge when a new version is approved.
3. The control bar at the room top shows "You lead · Offer control…". With a second teammate you can lend control; they accept from their Inbox.

**Minute 9: Agent spaces and the Activity row**
1. Admin, **Houses**, **Agents can create spaces**: Ask or Allow. In Ask, an agent's proposed House and rooms wait in a room's **Spaces** tab with **Approve** and **Decline**.
2. In the room chat, open the **Activity · N** row at the bottom to see system lines folded away. Use the "Focus on chat" button at the top right to hide the side panel.

**Minute 10: Connect Claude Code**
1. **Settings**, **Connect your own agent**. **Token name** "judge", **Agent name** "Claude Code". **Create token**.
2. Copy the `claude mcp add …` line (shown once) and run it in your terminal. The address is `https://koinos.xznon.online/mcp`.
3. In Claude Code ask it to list your Koinos rooms and tasks. Expected: it uses `get` with `rooms` and `tasks:mine`. Create a task in a room with **Assignee** set to **Nobody yet**, then have it `claim_task` that task. The task shows "Claimed by Claude Code for <you> · lease ends in mm:ss". See [guide/08-external-agents-mcp.md](guide/08-external-agents-mcp.md).
4. **Revoke** the token when done.

## 6. Not supported

- Only the Jira connector exists. A send posts one comment on one issue, visible to everyone who can see the issue. No restricted comment visibility.
- No inbound Jira sync or webhooks. Koinos does not create issues, change status or read comments except to check a send.
- No Confluence, Bitbucket or Rovo.
- No email. Invitation and reset links are shown once and you pass them on yourself.
- No live sockets. Screens poll every few seconds.
- No external-agent push. Your own agent claims tasks; Koinos does not call it.
- Agents answer only when addressed. They never post to Jira themselves.
- Koinos runs no model locally.
- Standalone shows the Jira issue key only, not its summary or status.

## 7. If something looks wrong

- "Paused · daily limit" or "Paused: model access off": the operator's spend limit or kill switch is on. Messages, tasks, drafts and approvals still work.
- An approval will not enable: you need the **Publisher** role in that room (Members, Edit roles) and no active hold.
- Teammate missing in the Person list: they have not opened Koinos on this site yet.
- Send says "Jira is not connected to this workspace.": open Koinos from Jira (not standalone) on a site where the app is installed.
- Anything else: <https://github.com/XZNON/koinos/issues>
