# Drafts and sending to Jira

Nothing leaves Koinos until a person with the Publisher role approves the exact text and confirms. Agents propose; people approve.

## Drafts

A draft is a Markdown document with numbered revisions.

- Open the **Drafts** tab of a room. **New draft** asks for a **Draft title** and **Draft text**, then **Create draft**.
- Open a draft (`/rooms/<id>/artifacts/<id>`) to edit it in **Draft (Markdown)** and **Save revision**.
- Each save names the revision it is based on. If someone saved in between you get an error instead of overwriting their work.
- People and agents both save revisions (the `save_draft` tool). Agent revisions are labelled "Agent".
- The revision list shows author, run, a `Stale` flag and the decisions each is based on.
- Only the controller of the room can edit. Others see "Only the current controller edits this draft."
- A draft can cite releases. Content that cites a release needs the release owner's clearance before an external send.
- A yellow, dismissible note "May conflict with <decision key> vN" can appear on a draft. It is advice only ([05](05-decisions-and-releases.md)).

## Propose a send

On the draft page, type the **Jira issue** key (for example CKO-1) and choose **Propose send**. This needs Jira connected; otherwise you see "Jira is not connected to this workspace." Agents can propose a send with `propose_send`, but they can never approve or confirm.

## The send card

One card per send, at the top of the draft and as a summary in chat. It always shows:

- the target issue key,
- the audience: "Everyone who can see CKO-1",
- the revision it points to,
- its holds, its approval, and only the buttons you may use.

Buttons you can see, depending on your roles:

| Button | Who | Does |
| --- | --- | --- |
| Approve | Publisher (a real person, not a persona) | Approves this exact revision, target and audience |
| Confirm send | Publisher, in Jira | Sends it |
| Confirm in Jira | Publisher, standalone | Opens the Koinos page in Jira to confirm there |
| Cancel send | The proposer or publisher | Cancels the send |
| Check again / Check in Jira | Publisher | Checks whether an unknown send was posted |
| Send again | Publisher | Starts a new send after an unknown outcome |

Approve is disabled while any hold is active, with the reason. If there is no publisher the card says "Needs a publisher".

Any change retires the approval. Saving a new revision, placing a hold, revoking a grant, or a full control transfer retire it. Retired approvals stay in the card history as "Approval retired · <reason>".

After Confirm send the card says "Sending…" with no buttons, then ends as `Posted · open in Jira`, `Failed · <reason>` with **Propose again**, or `Not sent · approve again` (nothing reached Jira). The Jira comment is created as the publisher. A 409 on any button refetches the card: "Updated by <person> just now".

## Holds

A hold blocks a send.

- **Editorial hold** (Place hold, with a **Reason**): "Paused by <person> · <reason>". Editors place it. The placer clears it with **Mark ready**. A Backup reviewer clears someone else's with **Clear as backup…** and a required reason.
- **Clearance hold**: "Guest clearance needed from <source room>". The source room's Disclosure owner clears it with **Grant clearance**. It applies when a draft cites a release.
- **Stale hold**: "Stale: based on <key> vN, current vM". Someone with Override stale uses **Override…** with a reason. It also clears itself when a new revision is saved on the current decision.

## Unknown outcome

If Koinos cannot tell whether Jira applied the comment (timeout or dropped reply), the send becomes `unknown`.

- A red P0 bar stays on every screen for the publisher: "We can't tell whether your Jira comment on <key> was posted. Sending again may post a duplicate." It cannot be dismissed.
- Buttons: **Check again** (**Check in Jira** standalone), **Open <key> in Jira**, **Send again…**.
- Under the bar: "No comment with this send's marker found yet" or "Found n comments with this marker".
- **Send again…** opens a dialog that repeats the duplicate warning and needs you to tick "I understand this may post a second comment". The new send needs a new approval and confirm.
- When Check again finds the comment the bar turns green "Posted · open in Jira" for 10 seconds.
- Other members see only "Checking delivery".
- Koinos never resends by itself.

## Limits

- V1 sends one thing: a comment on a Jira issue, visible to everyone who can see the issue. No restricted visibility.
- A persona (demo mode) cannot approve, confirm or send.
- Sending needs a Jira install. Koinos works without it.
