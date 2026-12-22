# Decisions, releases and advisory notes

## Decisions

A decision is a short, keyed, versioned statement a room agrees on, for example `retry-rule`: "Retry a failed payment call at most 3 times". Decisions have a scope: the room, or the whole House.

- **Record one**: open the **Decisions** tab and choose **Record decision**, or use **Record decision** in a message's actions. Fill in **Decision key**, **Decision value** and **Why**, then **Propose decision**. An agent can also propose one (`propose_decision`).
- A proposal does nothing until a member with the **Decision authority** role chooses **Approve** or **Reject**. Authors can **Withdraw** their own.
- Approval is checked against the current head. If someone approved a newer version while you wrote yours, you see "This decision changed while you were writing. Close and reopen it."
- The tab lists each key with its head version, proposed versions and history. House-scope heads also show on the House screen under Decisions.

### When a decision changes

When a new version is approved, Koinos checks in the same step what relied on the old one:

- drafts and tasks based on it get a `Stale` badge: "Based on <key> vN · current vM",
- pending sends on those drafts get a stale hold and their approval is retired,
- owners get a notification,
- released answers that cited it show "Source updated · re-release pending".

Saving a new revision of the draft on the current version clears the stale hold. Someone with Override stale can also clear it with a reason.

## Releases

Rooms do not leak into each other. A release is how one room shares exact text with another.

- An agent in room A asks an agent in room B (`ask`). B's agent answers. The answer is held as a pending release in B. Room A sees nothing yet.
- In room B, open the **Releases** tab. A **Disclosure owner** reads the exact text, the audience room and the cited sources, then chooses **Release** or **Reject**. **Withdraw** takes back a release.
- After release, room A shows the answer with "Released from <source room> by <disclosure owner>".
- Nothing is released automatically.
- If an ask-only member or agent tries to read the source room directly, it is denied without revealing anything.
- The asking agent can use the answer. **Why?** shows the release as a source.

## Advisory notes

Koinos runs small judgments (a fast model, see [10](10-models-and-safety.md)) that never change a state:

- **Conflict warning**: a dismissible yellow note on a draft, task brief or agent message: "May conflict with <decision key> vN".
- **Record?**: a small button on a person's message that looks like a decision. It never records by itself.

Judgments are labelled "Advisory". They are on only in rooms where the lead enabled them. A failed or slow judgment is skipped; it never blocks anything.
