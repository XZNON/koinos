import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { journeyStep, parseMarkers } from './journey.js';

const tools = [
  { function: { name: 'execute', parameters: { properties: { code: {} }, required: ['code'] } } },
];
const body = (results: string[]) => ({
  tools,
  messages: [
    { role: 'user', content: 'prompt' },
    ...results.map((content) => ({ role: 'tool', content })),
  ],
});
const ROOM = '01900000-0000-7000-8000-0000000000b1';
const AGENT = '01900000-0000-7000-8000-0000000000a1';
const TASK = '01900000-0000-7000-8000-0000000000c1';
const code = (b: ReturnType<typeof body>): string => {
  const s = journeyStep(b);
  return s.kind === 'tool' ? Object.values(s.args)[0]! : s.text;
};

describe('journey script', () => {
  it('parseMarkers: a task marker wins; room master markers carry their argument', () => {
    expect(parseMarkers('j-answer')).toEqual({ mode: 'answer', arg: '' });
    expect(parseMarkers(`j-ask=${ROOM}`)).toEqual({ mode: 'ask', arg: ROOM });
    expect(parseMarkers(`j-verify=${AGENT}:${TASK}`)).toEqual({
      mode: 'verify',
      arg: `${AGENT}:${TASK}`,
    });
    expect(parseMarkers('no markers')).toEqual({ mode: 'none', arg: '' });
  });

  it('ask: get of context, a denied get of the other room, ask to it, reply; no report', () => {
    const m = `j-ask=${ROOM}`;
    expect(code(body([]))).toContain("ref: 'context'");
    expect(code(body([m]))).toContain(`room:${ROOM}/messages`);
    expect(code(body([m, 'denied']))).toContain(`koinos.ask({ room_id: '${ROOM}'`);
    expect(code(body([m, 'denied', '{}']))).toContain('koinos.reply');
    expect(code(body([m, 'denied', '{}', '{}']))).toBe('Done.');
  });

  it('the ask task reports an answer; the verify task reports a fail; a work task passes', () => {
    expect(code(body(['j-answer']))).toContain('answer:');
    expect(code(body(['j-qa']))).toContain("outcome: 'fail'");
    expect(code(body(['j-work']))).toContain("outcome: 'pass'");
  });

  it('verify: delegates a verify child to the QA agent that depends on the task, then replies', () => {
    const m = `j-verify=${AGENT}:${TASK}`;
    const c = code(body([m]));
    expect(c).toContain('koinos.delegate');
    expect(c).toContain(`assignee_id: '${AGENT}'`);
    expect(c).toContain(`depends_on: ['${TASK}']`);
    expect(c).toContain("kind: 'verify'");
    expect(code(body([m, '{}']))).toContain('koinos.reply');
  });

  it('draft: save_draft on revision 1, then reply, and never a send', () => {
    const m = 'j-draft=01900000-0000-7000-8000-0000000000d1';
    expect(code(body([m]))).toContain('koinos.save_draft');
    expect(code(body([m]))).not.toContain('propose_send');
    expect(code(body([m, '{}']))).toContain('koinos.reply');
  });

  it('the start race repeats the step instead of advancing', () => {
    const m = `j-ask=${ROOM}`;
    expect(code(body([m, 'Unknown tool: koinos']))).toBe(code(body([m])));
  });

  it('the context read returns the marker of the latest journey step (draft, then verify, then ask), whatever the message order', async () => {
    const first = journeyStep(body([]));
    const src = first.kind === 'tool' ? Object.values(first.args)[0]! : '';
    const run = async (context: string): Promise<string> =>
      new (
        Object.getPrototypeOf(async () => 0).constructor as new (
          ...a: string[]
        ) => (...a: unknown[]) => Promise<string>
      )('tools', src)({ koinos: { get: async () => ({ markdown: context }) } });
    const ask = `[fake:j-ask=${ROOM}]`;
    const verify = `[fake:j-verify=${AGENT}:${TASK}]`;
    expect(await run(`${ask} ... ${verify}`)).toBe(`j-verify=${AGENT}:${TASK}`);
    expect(await run(`${verify} ... ${ask}`)).toBe(`j-verify=${AGENT}:${TASK}`);
    expect(await run(ask)).toBe(`j-ask=${ROOM}`);
  });

  it('no marker: a plain reply', () => {
    expect(code(body(['no markers']))).toContain('koinos.reply');
  });

  it('markers never appear in the demo seed', () => {
    const dir = join(dirname(fileURLToPath(import.meta.url)), '../../../../config/demo');
    for (const f of readdirSync(dir)) {
      expect(readFileSync(join(dir, f), 'utf8')).not.toContain('[fake:');
    }
  });
});
