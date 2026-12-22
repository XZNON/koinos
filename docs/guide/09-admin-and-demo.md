# Admin, Settings and demo mode

## Who is an admin

- In a Jira install, the first real person to open Koinos is the workspace admin. Later people are not.
- Standalone, the operator creates the first admin with the command line (`invite-admin`).
- Admins see **Admin** in the left navigation. Others get "Not found" if they open it.
- A **House admin** is a House grant flag; it is separate from workspace admin.

## Admin screen

Tabs: **People**, **Houses**, **Ops**, and **Demo** when demo mode applies. The tab is in the address as `?tab=`.

### People

- The list of people and agents in the workspace, with labels.
- **Invite**: enter an email, choose **Create invitation**. A one-time link is shown once; copy it. It is not sent by email. The person opens it, picks a display name and password and joins ("Create account and join"). The same screen has a grant level when you invite from a House.
- **Password reset**: choose a person, then **Create reset link**. The link is shown once.
- **Invitations** lists each as Member or Password reset with its state (pending, accepted) and **Revoke** for pending ones.

### Houses

- **Agents can create spaces**: Ask or Allow ([07](07-agent-spaces.md)).
- **House name** and **Create House**. You become its full-grant House admin.
- Each House lists **Grants**: Member, Level (Full or Explicit) and Role. To change one: choose a **Person**, a **Level**, tick **House admin** if wanted, then **Set grant**. **Make admin** and **Remove admin** change the House admin flag.

The Person list shows everyone who has a principal in the workspace. In a Jira install that means everyone who has opened Koinos at least once.

### Ops

Numbers from Koinos, not invented: **Spend, this workspace** per day against the ceiling, **Queues** (queued jobs, dead jobs, oldest queued age), **Runs** (failed in the last 24 hours, paused now) and "Model access off" when the operator kill switch is on.

### Demo

Shown to a workspace admin when the operator allows demo mode (`KOINOS_DEMO_MODE_ALLOWED`) and the workspace has no Houses yet, or is already a demo workspace. Creating any House first hides it. See below.

## Settings

Open **Settings** from the left navigation.

- **Appearance**: System, Light or Dark.
- **Use Koinos outside Jira** (Jira only): **Create a code** gives an 8-character code and an **Open Koinos outside Jira** link. The code works once and expires in 10 minutes. Open the link, then sign in or create an account. This joins your standalone account to your Jira identity. If one is already linked you get "You already have a Koinos account linked to this Jira site."
- **Connect your own agent**: personal access tokens ([08](08-external-agents-mcp.md)).
- Sign out is the **Sign out** button in the header (standalone).

## Sign-in and invitations (standalone)

- `/login`: **Email**, **Password**, **Sign in**. Wrong email or password gives the same message either way. Sign-in is limited to 10 tries a minute.
- `/invite#<token>`: the invitation link. Shows the workspace, House and grant. Create an account and join, or sign in with an existing one.
- `/reset#<token>`: set a new password.
- `/link#<code>`: finish "Use Koinos outside Jira".
- An email can have accounts in several workspaces; switch with the workspace switcher in the header.

## Demo mode

Demo mode lets one person play a whole team. It exists only in a workspace the operator allowed it for.

- **Set up**: Admin, **Demo** tab, "Set up the Codegeist demo". Enter a **Jira issue key** from your Jira site (for example CKO-1; Koinos checks it can read it), choose **Review setup**, then **Set up demo**. It cannot be undone: the workspace stays a demo workspace. You must be admin and the workspace must have no Houses yet.
- It seeds the **Checkout** House with rooms **Frontend**, **Backend** (private) and **QA**, agents for each, and simulated people **Ben** and **Casey**. You play the presenter (Asha) with full grant, House admin and the Publisher role in Frontend. A starting decision `retry-rule` is seeded. Nothing happens on a timer; the one seeded message says it is a system message.
- **Persona switcher** in the header: "You (<your name>, as Asha)", "Ben · Simulated", "Casey · Simulated". Switching refetches everything.
- While acting as a persona, an amber bar says "Acting as Ben (Simulated). Actions are recorded as Ben, by <your name>. Sending to Jira is off." Approve, Confirm send, Send again and Check again are hidden. Only your real account posts to Jira. A persona cannot create tokens.
- A **Demo workspace** badge shows in the header for everyone in the workspace.
- **Drop the next Jira reply** (Demo tab): the next real send is made but its response is discarded, so the send ends `unknown`. Use it to show the P0 bar and **Check again**.

If demo mode is not available you see "Demo mode is not available here." and there is no persona switcher.
