/**
 * The attempt script (S7d, `MODE=script`): a scripted model that drives OpenCode through Code Mode
 * `execute` for attempt e2e. It is keyed on markers in the task text and the compiled context, which
 * come only from e2e task titles, briefs, restart directions and replies, never from the demo seed.
 *
 * The first step reads the context and returns only the markers it contains, so every later decision
 * is made on what the compiled context carried (08 §2 section 4: checkpoint, direction, answer).
 *
 * - `[fake:report]` (for example in a restart direction) or `[fake:answered]` (in the person's reply):
 *   save a checkpoint, then `report` a pass.
 * - `[fake:hold]`: stall at once (a reply run whose chip a person stops).
 * - `[fake:direct=<task id>]` (a message to the room master): `direct_task` restart of that task, then `reply`.
 * - `[fake:ask=<person id>]`: `request_input` to that person, then close with text.
 * - `[fake:hang]`: save a checkpoint, then stall so the attempt stays running until a person stops it.
 * - None: close with text.
 */
import { findExecute, type ChatBody, type ChatMessage } from './g7.js';

export type AttemptStep =
  | { kind: 'tool'; name: string; args: Record<string, string>; say?: string }
  | { kind: 'text'; text: string }
  | { kind: 'stall' };

const GET = `const r = await tools.koinos.get({ ref: 'context' }); const s = JSON.stringify(r); const out = []; for (const m of ['[fake:report]', '[fake:answered]', '[fake:hang]']) if (s.includes(m)) out.push(m); const a = s.match(/\\[fake:(ask|direct)=[0-9a-f-]{36}\\]/); if (a) out.push(a[0]); return out.join(' ') || 'no markers';`;
const CHECKPOINT = `const r = await tools.koinos.checkpoint({ completed_steps: ['read the brief'], next_step: 'verify the form', open_questions: [], evidence_refs: [] }); return JSON.stringify(r);`;
const REPORT = `const r = await tools.koinos.report({ summary: 'Verified by the scripted attempt model.', outcome: 'pass' }); return JSON.stringify(r);`;
const direct = (taskId: string): string =>
  `const r = await tools.koinos.direct_task({ task_id: '${taskId}', action: 'restart', direction: '[fake:report] restarted by the master' }); return JSON.stringify(r);`;
const REPLY = `const r = await tools.koinos.reply({ body: 'Restarted the task as directed.' }); return JSON.stringify(r);`;
const ask = (personId: string): string =>
  `const r = await tools.koinos.request_input({ person_id: '${personId}', question: 'Which environment should I use?' }); return JSON.stringify(r);`;

const text = (m: ChatMessage): string =>
  typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? '');

export type AttemptMode = 'hold' | 'direct' | 'report' | 'ask' | 'hang' | 'none';

/** The mode the conversation asks for; an answer or a report marker wins so a later attempt can redirect. */
export function modeOf(messages: readonly ChatMessage[]): AttemptMode {
  // The model's own tool calls are not input: only what it was given counts.
  const all = messages
    .filter((m) => m.role !== 'assistant')
    .map(text)
    .join('\n');
  if (all.includes('[fake:hold]')) return 'hold';
  if (all.includes('[fake:report]') || all.includes('[fake:answered]')) return 'report';
  if (/\[fake:direct=[0-9a-f-]{36}\]/.test(all)) return 'direct';
  if (/\[fake:ask=[0-9a-f-]{36}\]/.test(all)) return 'ask';
  if (all.includes('[fake:hang]')) return 'hang';
  return 'none';
}

/** The next step from the number of tool results already in the conversation. */
export function attemptStep(body: ChatBody): AttemptStep {
  const messages = body.messages ?? [];
  // The start race (the MCP namespace is not registered yet) repeats the step instead of advancing.
  const done = messages.filter((m) => m.role === 'tool' && !/Unknown tool/i.test(text(m))).length;
  const mode = modeOf(messages);
  const exec = findExecute(body.tools);
  const call = (code: string): AttemptStep =>
    exec
      ? { kind: 'tool', name: exec.name, args: { [exec.arg]: code } }
      : { kind: 'text', text: 'Done.' };
  if (done === 0 && mode !== 'hold') return call(GET);
  if (mode === 'none') return { kind: 'text', text: 'Done.' };
  // A reply that never finishes, so its chip can be stopped from the room.
  if (mode === 'hold') return { kind: 'stall' };
  if (mode === 'direct') {
    // The room master (a reply run) restarts the named task with `direct_task`, then answers.
    const id = /\[fake:direct=([0-9a-f-]{36})\]/.exec(messages.map(text).join('\n'))?.[1] ?? '';
    if (done === 1) return call(direct(id));
    return done === 2 ? call(REPLY) : { kind: 'text', text: 'Done.' };
  }
  if (mode === 'ask') {
    const id = /\[fake:ask=([0-9a-f-]{36})\]/.exec(messages.map(text).join('\n'))?.[1] ?? '';
    return done === 1 ? call(ask(id)) : { kind: 'text', text: 'Waiting for the answer.' };
  }
  if (done === 1) {
    // Assistant text before the tool call completes a text part, which the supervisor keeps as the
    // late result if the attempt is stopped afterwards.
    const step = call(CHECKPOINT);
    return step.kind === 'tool' ? { ...step, say: 'Progress: still checking the form.' } : step;
  }
  if (mode === 'hang') return { kind: 'stall' };
  if (done === 2) return call(REPORT);
  return { kind: 'text', text: 'Done.' };
}
