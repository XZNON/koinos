/**
 * The journey script (S14b, `MODE=journey`): a scripted model for the demo journey of 10 section 8.
 * It drives OpenCode through Code Mode `execute`. Markers appear only in e2e message, task and
 * direction text, never in `config/demo/` (a unit test checks the seed). The first step reads the
 * compiled context and returns the markers it carries (a later step outranks an earlier one: draft, then verify, then ask, because
 * the context keeps earlier messages); every later step follows from that result.
 *
 * - `[fake:j-ask=<room id>]` (a message to the room master): a `get` of that room's messages, which the
 *   run may not read (the "could not be read here" row), then `ask` to that room, then `reply`.
 * - `[fake:j-answer]` (in the ask task): `report` with an answer.
 * - `[fake:j-verify=<agent id>:<task id>]`: `delegate` a verify child to the agent, depending on the
 *   task, then `reply`.
 * - `[fake:j-qa]` (in the verify task): `report` outcome fail with a finding.
 * - `[fake:j-work]` (in a work task): `report` outcome pass.
 * - `[fake:j-draft=<artifact id>]` (a message to the room master): `save_draft` revision 2, then `reply`.
 * - `[fake:j-redraft=<artifact id>:<base rev>]` (a message to the room master, step 8): `save_draft` on that
 *   base revision, then `reply`. It outranks `j-draft`, which the context still carries.
 * - `[fake:j-hang]` (in a verify task, step 9): `checkpoint` with a progress text (kept as the late result
 *   when the attempt is stopped), then stall. A restart direction with `[fake:j-qa]` reports instead.
 * - None: `reply` with a short text (a plain mention).
 */
import { findExecute, type ChatBody, type ChatMessage } from './g7.js';

export type JourneyStep =
  | { kind: 'tool'; name: string; args: Record<string, string>; say?: string; delayMs?: number }
  | { kind: 'text'; text: string }
  | { kind: 'stall' };

export type JourneyMode =
  'ask' | 'answer' | 'verify' | 'qa' | 'work' | 'draft' | 'redraft' | 'hang' | 'none';

const GET = `const r = await tools.koinos.get({ ref: 'context' }); const s = JSON.stringify(r); const found = []; for (const k of ['redraft', 'draft', 'verify', 'ask']) { const all = [...s.matchAll(new RegExp('\\\\[fake:j-' + k + '=([^\\\\]]*)\\\\]', 'g'))]; if (all.length) { found.push('j-' + k + '=' + all[all.length - 1][1]); break; } } for (const k of ['answer', 'qa', 'work', 'hang']) if (s.includes('[fake:j-' + k + ']')) found.push('j-' + k); return found.join(' ') || 'no markers';`;
const REPLY = (body: string): string =>
  `const r = await tools.koinos.reply({ body: ${JSON.stringify(body)} }); return JSON.stringify(r);`;
const DENIED_GET = (roomId: string): string =>
  `let out = 'read'; try { const r = await tools.koinos.get({ ref: 'room:${roomId}/messages' }); out = JSON.stringify(r).slice(0, 200); } catch (e) { out = 'denied'; } return out;`;
const ASK = (roomId: string): string =>
  `const r = await tools.koinos.ask({ room_id: '${roomId}', question: 'What is the retry rule for payment calls? [fake:j-answer]' }); return JSON.stringify(r);`;
const ANSWER = `const r = await tools.koinos.report({ summary: 'Answered from the Backend room.', answer: 'Retry a failed payment call at most 3 times, with exponential backoff.', outcome: 'none', evidence_refs: [], cited_decision_revision_ids: [] }); return JSON.stringify(r);`;
const DELEGATE = (agentId: string, taskId: string): string =>
  `const r = await tools.koinos.delegate({ title: 'Verify build 42', brief: 'Verify the checkout form on build 42. [fake:j-qa]', expected_result: 'A pass or fail with the finding', kind: 'verify', assignee_id: '${agentId}', depends_on: ['${taskId}'] }); return JSON.stringify(r);`;
const QA = `const r = await tools.koinos.report({ summary: 'The submit button is hidden on mobile.', outcome: 'fail', evidence_refs: [], cited_decision_revision_ids: [] }); return JSON.stringify(r);`;
const WORK = `const r = await tools.koinos.report({ summary: 'Done as described.', outcome: 'pass', evidence_refs: [], cited_decision_revision_ids: [] }); return JSON.stringify(r);`;
const DRAFT = (artifactId: string): string =>
  `const r = await tools.koinos.save_draft({ artifact_id: '${artifactId}', base_rev_no: 1, body: 'Checkout retries failed payment calls at most 3 times, conflicting with the plan.', based_on_decision_revision_ids: [], cites_publication_ids: [] }); return JSON.stringify(r);`;
const REDRAFT = (artifactId: string, baseRev: string): string =>
  `const r = await tools.koinos.save_draft({ artifact_id: '${artifactId}', base_rev_no: ${Number(baseRev)}, body: 'Checkout retries failed payment calls at most 5 times, as the approved plan says.', based_on_decision_revision_ids: [], cites_publication_ids: [] }); return JSON.stringify(r);`;
const CHECKPOINT = `const r = await tools.koinos.checkpoint({ completed_steps: ['read the brief'], next_step: 'verify the form', open_questions: [], evidence_refs: [] }); return JSON.stringify(r);`;

const PLAIN_REPLY_DELAY_MS = 4000;

const text = (m: ChatMessage): string =>
  typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? '');

/** The marker result of step 0 and the mode and argument it names. */
export function parseMarkers(result: string): { mode: JourneyMode; arg: string } {
  // A task's own marker (answer, qa, work) wins over the room master ones, which a task cannot carry.
  for (const k of ['answer', 'qa', 'work', 'hang'] as const) {
    if (new RegExp(`(^|\\s)j-${k}(\\s|$)`).test(result)) return { mode: k, arg: '' };
  }
  const m = /(?:^|\s)j-(ask|verify|draft|redraft)=([^\s"]*)/.exec(result);
  if (m?.[1]) return { mode: m[1] as JourneyMode, arg: m[2] ?? '' };
  return { mode: 'none', arg: '' };
}

/** The next step from the tool results already in the conversation (a start race repeats the step). */
export function journeyStep(body: ChatBody): JourneyStep {
  const messages = body.messages ?? [];
  const results = messages
    .filter((m) => m.role === 'tool' && !/Unknown tool/i.test(text(m)))
    .map(text);
  const exec = findExecute(body.tools);
  const call = (code: string): JourneyStep =>
    exec
      ? { kind: 'tool', name: exec.name, args: { [exec.arg]: code } }
      : { kind: 'text', text: 'Done.' };
  if (results.length === 0) return call(GET);
  const { mode, arg } = parseMarkers(results[0] ?? '');
  const seq: string[] = [];
  if (mode === 'ask') seq.push(DENIED_GET(arg), ASK(arg), REPLY('I asked the Backend room.'));
  else if (mode === 'verify') {
    const [agentId = '', taskId = ''] = arg.split(':');
    seq.push(DELEGATE(agentId, taskId), REPLY('I asked the QA agent to verify build 42.'));
  } else if (mode === 'draft') seq.push(DRAFT(arg), REPLY('I revised the draft.'));
  else if (mode === 'redraft') {
    const [artifactId = '', baseRev = '1'] = arg.split(':');
    seq.push(REDRAFT(artifactId, baseRev), REPLY('I revised the draft again.'));
  } else if (mode === 'hang') seq.push(CHECKPOINT, 'stall');
  else if (mode === 'answer') seq.push(ANSWER);
  else if (mode === 'qa') seq.push(QA);
  else if (mode === 'work') seq.push(WORK);
  else seq.push(REPLY('Answer from the journey model.'));
  const next = seq[results.length - 1];
  if (next === 'stall') return { kind: 'stall' };
  // A plain mention answers after a few seconds, so its Queued and Answering chips outlive one feed poll.
  if (mode === 'none' && next)
    return { ...call(next), delayMs: PLAIN_REPLY_DELAY_MS } as JourneyStep;
  if (next === CHECKPOINT) {
    // Text before the tool call is kept as the late result when the attempt is stopped afterwards.
    const step = call(next);
    return step.kind === 'tool' ? { ...step, say: 'Progress: still checking the form.' } : step;
  }
  return next ? call(next) : { kind: 'text', text: 'Done.' };
}
