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
  return s.kind === 'tool' ? Object.values(s.args)[0]! : s.kind === 'text' ? s.text : 'stall';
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

  it('redraft: save_draft on the named base revision, then reply; it outranks an earlier draft marker', () => {
    const m = 'j-redraft=01900000-0000-7000-8000-0000000000d1:2';
    const c = code(body([m]));
    expect(c).toContain('koinos.save_draft');
    expect(c).toContain("artifact_id: '01900000-0000-7000-8000-0000000000d1'");
    expect(c).toContain('base_rev_no: 2');
    expect(c).not.toContain('propose_send');
    expect(code(body([m, '{}']))).toContain('koinos.reply');
    expect(parseMarkers(m)).toEqual({
      mode: 'redraft',
      arg: '01900000-0000-7000-8000-0000000000d1:2',
    });
    const first = journeyStep(body([]));
    const src = first.kind === 'tool' ? Object.values(first.args)[0]! : '';
    expect(src.indexOf("'redraft'")).toBeGreaterThan(-1);
    expect(src.indexOf("'redraft'")).toBeLessThan(src.indexOf("'draft'"));
  });

  it('hang: a checkpoint with a progress text (the late result), then the model stalls; no report', () => {
    const first = journeyStep(body(['j-hang']));
    expect(first.kind).toBe('tool');
    expect(first.kind === 'tool' ? Object.values(first.args)[0] : '').toContain(
      'koinos.checkpoint',
    );
    expect(first.kind === 'tool' ? first.say : '').toContain('still checking');
    expect(journeyStep(body(['j-hang', '{}']))).toEqual({ kind: 'stall' });
  });

  it('a restart direction with the qa marker reports, even though the brief still carries the hang marker', () => {
    expect(parseMarkers('j-qa j-hang')).toEqual({ mode: 'qa', arg: '' });
    expect(code(body(['j-qa j-hang']))).toContain("outcome: 'fail'");
  });

  it('the start race repeats the step instead of advancing', () => {
    const m = `j-ask=${ROOM}`;
    expect(code(body([m, 'Unknown tool: koinos']))).toBe(code(body([m])));
  });

  it('the context read prefers the latest journey step (draft, then verify, then ask), whatever the message order', () => {
    const first = journeyStep(body([]));
    const src = first.kind === 'tool' ? Object.values(first.args)[0]! : '';
    expect(src).toContain("['redraft', 'draft', 'verify', 'ask']");
    expect(src).toContain('break;');
  });

  it('no marker: a plain reply', () => {
    expect(code(body(['no markers']))).toContain('koinos.reply');
  });

  it('a plain reply is slow enough for its Queued and Answering chips to be seen between two polls', () => {
    const step = journeyStep(body(['no markers']));
    expect(step.kind === 'tool' ? step.delayMs : 0).toBeGreaterThanOrEqual(4000);
    // The scripted steps (ask, draft, report) are not slowed.
    const ask = journeyStep(body([`j-ask=${ROOM}`]));
    expect(ask.kind === 'tool' ? ask.delayMs : undefined).toBeUndefined();
  });

  it('markers never appear in the demo seed', () => {
    const dir = join(dirname(fileURLToPath(import.meta.url)), '../../../../config/demo');
    for (const f of readdirSync(dir)) {
      expect(readFileSync(join(dir, f), 'utf8')).not.toContain('[fake:');
    }
  });
});
