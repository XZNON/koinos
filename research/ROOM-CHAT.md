# Two people talking to one room agent

Research proposal for the Codegeist UI, December 2, 2026. The room is shared. Each request retains its author, the message it answers, and its own status.

## Two questions arrive together

For the first demo, either participant can address the room agent by selecting it, mentioning it, or replying to it. Human conversation can supply relevant shared context without requesting a response. Display both questions immediately. For independent direct questions, start the first one the room accepted and mark the second as queued. Attach each answer to its originating message so both readers can follow it if someone speaks in between. A slow external check can leave one request visibly waiting and let an independent question proceed. A dependent question can use a conditional answer or wait for the missing fact.

At the start of each reply, read the question, its reply thread, relevant room-visible updates and the current approved facts. A published answer to the first person can explain a reference in the second question even if both questions arrived before the first answer. Preserve uncertainty and consult the source for consequential facts. When wording such as “that one” has two plausible targets, ask which was meant. A turn already in progress has a defined starting point. Handle a correction that arrives mid-answer explicitly and refresh the decision before any consequential action. Check authority for the requester and disclosure for the whole audience.

## Example and acceptance checks

The approved venue is Oak Hall. Asha asks if River House could work. Ben asks where guests should go. Answer Ben with Oak Hall and explain the proposal if relevant. If the authorized organizer subsequently approves River House for the room, the same question should yield River House. If Ben replies “Does it have step-free access?” directly to Asha's River House discussion, use River House as the subject, identify it as a candidate if still proposed, and verify access separately.

Replay independent simultaneous questions, an explicit follow-up, a long-running lookup, a mid-turn venue approval, and a private update. Check that every direct question gets a visible status and a correctly attached reply, the right venue and revision are used, and a request cannot disclose restricted material or borrow another participant's authority. Compare waiting time and missed or misdirected replies before adding parallel answers. No Koinos user test or latency measurement has been run.

## A private venue answer and a contested send

Candidate demo roles: Asha can publish the invitation and Ben can edit and pause its pending send. The planning room has a designated person who may release the confirmed venue to a named audience. Asha's membership alone grants the shared agent no private access. On an ask-only request, the room can release “River House” for the event room. Until then the shared agent can say that it has no confirmed venue to share. Permission to include the venue in an invitation to guests is checked separately.

In the event room, “Send” opens a shared preview of the exact draft and recipients. Both participants see the same status. Asha can confirm sending, and Ben can pause while editing. Process a permitted hold immediately against the pending send, including while the agent is busy answering chat. Ben can mark his revision ready. Asha then reviews the current version and recipients. If an editor is unavailable, an authorized publisher may resolve an editorial hold explicitly with a visible reason if policy allows. Audience restrictions still apply. Session control alone grants no publication permission.

The final send checks current authority, disclosure, draft version, recipients and holds together. A hold accepted before dispatch blocks that send. After dispatch begins show the actual delivery status; a later objection cannot guarantee cancellation. Show “Sent” only after confirmation. Test both event orders and a change of draft between preview and confirmation. This is a design proposal.

LangChain's human-in-the-loop middleware can interrupt selected tool calls for a review decision. GitHub offers dismissal of stale approvals on changed work. Google Sheets supports publishing a selected portion with separate sharing controls. These precedents inform action review, version-specific approval, and audience-specific disclosure; the role assignments above are Koinos proposals. [LangChain review](https://docs.langchain.com/oss/python/langchain/human-in-the-loop) · [GitHub protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches) · [Google publishing controls](https://support.google.com/docs/answer/183965)

## Research basis

OpenClaw documents queueing a follow-up under its sender and, in Discord groups, separating another person's ordinary request from active work. Slack lets agent developers attach a response to a thread, retrieve its history, and choose additional context. These are implementation precedents for keeping turn ownership visible while allowing shared context. [OpenClaw command queue](https://github.com/openclaw/openclaw/blob/main/docs/concepts/queue.md) · [Slack agent development](https://docs.slack.dev/ai/developing-agents/)

The EMNLP paper *Who Is Speaking to Whom?* studies identifying missing addressees in multiparty dialogue. It motivates giving people explicit ways to address and reply in a room. It does not evaluate queue fairness, reply latency, or this proposed interface. [Paper and abstract](https://aclanthology.org/D19-1199/)
