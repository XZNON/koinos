# Control, handoffs and the inbox

## Control

The **controller** is whoever may give instructions to a room's or task's agents right now: the owner, or the holder of an active control lease. Everyone else can still ask; agents answer them read-only.

The control bar is in the header of a room or task:

| You see | Means |
| --- | --- |
| "You lead · Offer control…" | You are the owner and in control |
| "You have control until hh:mm · Return" | You hold a lease |
| "<person> has control until hh:mm · Take back" | You are the owner and lent it out |
| "<person> is in control" | Someone else is the controller |

### Lend control (lease)

1. Choose **Offer control…** in the control bar (shown only if you may).
2. Pick **Offer control** (temporary) and **To** a person. The dialog says "Lend control for a while. You can take it back."
3. The person gets a notification and a **Handoff offer** screen. They **Accept** or **Decline**. The offer expires if unanswered.
4. The holder uses **Return** when done. The owner can **Take back** any time, or the lease expires.

A lease never touches approvals.

### Hand over (transfer)

Choose **Offer transfer**. A transfer permanently changes the room lead or the task owner.

- It happens at a safe checkpoint, when no attempt is live and no send is dispatching. Meanwhile the target shows "Transfer to <person> waits for running work" and the composer says "New agent work is paused during the transfer". The owner can choose **Cancel running work**.
- After it, the feed says "<person> now leads this room" and every pending send shows "Approval retired · transfer · needs fresh approval".
- The recipient sees only what they may already access.
- A grantor can **Cancel offer** before it is accepted.

If the controller changed while you were typing you see "Control changed" and nothing you typed is lost.

## Inbox

**Inbox** (left navigation, or the bell in the header) lists durable notifications ordered by priority, then time.

| Priority | Examples |
| --- | --- |
| P0 | An unknown Jira send. Pinned until resolved. Cannot be dismissed |
| P1 | A handoff offer, a task waiting on you, a stale or escalated item, a release waiting for you |
| P2 | A task offered to you, a space proposal, a decision to approve |
| P3 | Lowest priority |

An item shows only the kind of subject and the room name, never the content. Opening an item checks your access again; if you lost it you see "Not found or no access". The bell shows your unread count and a red P0 count, and the list refreshes about every 10 seconds. The Home screen shows the top items.
