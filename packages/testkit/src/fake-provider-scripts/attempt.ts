/**
 * The attempt script (S7d, `MODE=script`): a scripted model that drives OpenCode through Code Mode
 * `execute` for attempt e2e. It is keyed on markers in the conversation, which come only from e2e task
 * titles, briefs and restart directions, never from the demo seed.
 *
 * - `[fake:report]` present: read the context, save a checkpoint, then `report` a pass.
 * - `[fake:hang]` present (and no `[fake:report]`): read the context, save a checkpoint, then stall
 *   so the attempt stays running until a person stops it.
 * - Neither: read the context and close with text.
 *
 * A restart's `direction` lands in the new attempt's checkpoint notes, so "Restart with
 * `[fake:report] go on`" turns a hanging task into one that reports.
 */
import { findExecute, type ChatBody, type ChatMessage } from './g7.js';

export type AttemptStep =
  | { kind: 'tool'; name: string; args: Record<string, string> }
  | { kind: 'text'; text: string }
  | { kind: 'stall' };

const GET = `const r = await tools.koinos.get({ ref: 'context' }); return JSON.stringify(r).slice(0, 8000);`;
const CHECKPOINT = `const r = await tools.koinos.checkpoint({ completed_steps: ['read the brief'], next_step: 'verify the form', open_questions: [], evidence_refs: [] }); return JSON.stringify(r);`;
const REPORT = `const r = await tools.koinos.report({ summary: 'Verified by the scripted attempt model.', outcome: 'pass' }); return JSON.stringify(r);`;

const text = (m: ChatMessage): string =>
  typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? '');

export type AttemptMode = 'report' | 'hang' | 'none';

/** The mode the conversation asks for; `[fake:report]` wins so a restart direction can redirect. */
export function modeOf(messages: readonly ChatMessage[]): AttemptMode {
  const all = messages.map(text).join('\n');
  if (all.includes('[fake:report]')) return 'report';
  if (all.includes('[fake:hang]')) return 'hang';
  return 'none';
}

/** The next step from the number of tool results already in the conversation. */
export function attemptStep(body: ChatBody): AttemptStep {
  const messages = body.messages ?? [];
  const done = messages.filter((m) => m.role === 'tool').length;
  const mode = modeOf(messages);
  const exec = findExecute(body.tools);
  const call = (code: string): AttemptStep =>
    exec
      ? { kind: 'tool', name: exec.name, args: { [exec.arg]: code } }
      : { kind: 'text', text: 'Done.' };
  if (done === 0) return call(GET);
  if (mode === 'none') return { kind: 'text', text: 'Done.' };
  if (done === 1) return call(CHECKPOINT);
  if (mode === 'hang') return { kind: 'stall' };
  if (done === 2) return call(REPORT);
  return { kind: 'text', text: 'Done.' };
}
