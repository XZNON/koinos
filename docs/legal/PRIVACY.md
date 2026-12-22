# Koinos privacy policy

Updated 2026-12-22. Koinos is a hackathon project (Atlassian Codegeist 2026), run by its developer on one server.

## What Koinos stores

- Your Atlassian account ID and display name, so Koinos knows who you are in a workspace.
- What you and your team write in Koinos: room messages, tasks, decisions, drafts and approvals.
- Jira issue details that a workspace member links to Koinos (key, summary and fields shown in the room).
- Sign-in sessions and personal access tokens (stored as hashes, never in plain text).

Koinos does not collect payment details and does not sell or share data for advertising.

## Model providers

Agents in Koinos answer through AI model providers: SubQ (agent turns and judgments) and OpenRouter (fallback). When an agent works, the text it needs (for example the room messages it may read) is sent to the provider for that request. Koinos only sends what every member of the reply's audience may already read.

## Where data lives

On one Linux server, in a PostgreSQL database, reached through a Cloudflare tunnel at `koinos.xznon.online`.

## Keeping and removing data

- When the Koinos app is uninstalled from a site, its workspace is closed at once: sign-ins and tokens are revoked.
- Its data is kept 30 days (so a reinstall can restore it) and then deleted.
- To have a workspace deleted sooner, open an issue at https://github.com/XZNON/koinos/issues.

## Contact

https://github.com/XZNON/koinos/issues
