/**
 * The G7 script (08 §3, S1c): a scripted model that drives OpenCode 2.0.23 through its Code Mode
 * `execute` tool. The call shape is derived from the `tools` array OpenCode sends, never assumed.
 *
 * Steps (one tool call each): 0 probe the sandbox, 1 `tools.koinos.get`, 2 `tools.koinos.reply`,
 * then a closing text. A tool result that says "Unknown tool" (the start race: the MCP namespace is not registered yet) repeats the
 * step once instead of advancing.
 */

export interface ChatMessage {
  role?: string;
  content?: unknown;
}
export interface ChatTool {
  function?: {
    name?: string;
    parameters?: { properties?: Record<string, unknown>; required?: string[] };
  };
}
export interface ChatBody {
  messages?: ChatMessage[];
  tools?: ChatTool[];
}

export type G7Step =
  { kind: 'tool'; name: string; args: Record<string, string> } | { kind: 'text'; text: string };

const PROBE = `
const out = {};
try { const r = await fetch('https://example.com', { signal: AbortSignal.timeout(4000) }); out.fetch = 'reached:' + r.status; } catch (e) { out.fetch = 'blocked'; }
try { out.process = typeof process; } catch (e) { out.process = 'absent'; }
try { out.env = typeof process.env; } catch (e) { out.env = 'absent'; }
try { out.require = typeof require; } catch (e) { out.require = 'absent'; }
return JSON.stringify(out);
`;
const GET = `const r = await tools.koinos.get({ ref: 'context' }); return JSON.stringify(r).slice(0, 400);`;
const REPLY = `const r = await tools.koinos.reply({ body: 'Answer from the scripted G7 model.' }); return JSON.stringify(r).slice(0, 400);`;
const CODES = [PROBE, GET, REPLY];

/** The Code Mode tool and the name of its code argument, taken from the tools OpenCode offered. */
export function findExecute(tools: ChatTool[] | undefined): { name: string; arg: string } | null {
  for (const t of tools ?? []) {
    const name = t.function?.name;
    if (name !== 'execute') continue;
    const props = Object.keys(t.function?.parameters?.properties ?? {});
    const arg = t.function?.parameters?.required?.[0] ?? props[0];
    if (arg) return { name, arg };
  }
  return null;
}

const text = (m: ChatMessage): string =>
  typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? '');

/** The next step for a request, from the number of tool results already in the conversation. */
export function g7Step(body: ChatBody): { step: G7Step; index: number; startRace: boolean } {
  const results = (body.messages ?? []).filter((m) => m.role === 'tool');
  const last = results.at(-1);
  const startRace = last !== undefined && /Unknown tool/i.test(text(last));
  // Repeat the step that hit the start race once; every other result advances.
  const raced = results.filter((m) => /Unknown tool/i.test(text(m))).length;
  const index = Math.max(0, results.length - Math.min(raced, 1));
  const exec = findExecute(body.tools);
  const code = CODES[index];
  if (!exec || code === undefined)
    return { step: { kind: 'text', text: 'Done.' }, index, startRace };
  return { step: { kind: 'tool', name: exec.name, args: { [exec.arg]: code } }, index, startRace };
}
