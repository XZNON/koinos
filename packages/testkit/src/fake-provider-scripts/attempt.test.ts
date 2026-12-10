import { describe, expect, it } from 'vitest';
import { attemptStep, modeOf } from './attempt.js';

const tools = [
  {
    function: {
      name: 'execute',
      parameters: { properties: { code: {} }, required: ['code'] },
    },
  },
];
const body = (prompt: string, results: string[]) => ({
  tools,
  messages: [
    { role: 'user', content: prompt },
    ...results.map((content) => ({ role: 'tool', content })),
  ],
});
const PERSON = '01900000-0000-7000-8000-000000000001';

describe('attempt script', () => {
  it('modeOf: a report or answer marker wins over hang, so a restart direction redirects', () => {
    expect(modeOf([{ role: 'user', content: 'x [fake:hang]' }])).toBe('hang');
    expect(modeOf([{ role: 'tool', content: '[fake:hang] [fake:report]' }])).toBe('report');
    expect(modeOf([{ role: 'tool', content: `[fake:ask=${PERSON}] [fake:answered]` }])).toBe(
      'report',
    );
    expect(modeOf([{ role: 'user', content: `[fake:ask=${PERSON}]` }])).toBe('ask');
    expect(modeOf([{ role: 'user', content: 'plain' }])).toBe('none');
  });

  it('hang: get, checkpoint, then stall', () => {
    const p = 'Verify [fake:hang]';
    expect(attemptStep(body(p, []))).toMatchObject({ kind: 'tool' });
    expect(JSON.stringify(attemptStep(body(p, ['[fake:hang]'])))).toContain('koinos.checkpoint');
    expect(attemptStep(body(p, ['[fake:hang]', '{}']))).toEqual({ kind: 'stall' });
  });

  it('a direction marker in the context turns the same task into one that reports', () => {
    const p = 'Verify [fake:hang]';
    const seen = ['[fake:report] [fake:hang]', '{}'];
    expect(JSON.stringify(attemptStep(body(p, seen)))).toContain('koinos.report');
  });

  it('ask: request_input to the named person once, then text', () => {
    const p = `Verify [fake:ask=${PERSON}]`;
    expect(JSON.stringify(attemptStep(body(p, [`[fake:ask=${PERSON}]`])))).toContain(
      `request_input({ person_id: '${PERSON}'`,
    );
    expect(attemptStep(body(p, [`[fake:ask=${PERSON}]`, '{}'])).kind).toBe('text');
  });

  it('direct: the master restarts the named task with direct_task, then replies', () => {
    const id = '01900000-0000-7000-8000-0000000000aa';
    const p = `@master [fake:direct=${id}]`;
    const m = `[fake:direct=${id}]`;
    expect(modeOf(body(p, []).messages)).toBe('direct');
    expect(JSON.stringify(attemptStep(body(p, [m])))).toContain(
      `direct_task({ task_id: '${id}', action: 'restart'`,
    );
    expect(JSON.stringify(attemptStep(body(p, [m, '{}'])))).toContain('koinos.reply');
  });

  it("a restarted task whose history holds the direct message reports; the model's own calls do not count", () => {
    const id = '01900000-0000-7000-8000-0000000000aa';
    expect(modeOf([{ role: 'tool', content: `[fake:report] [fake:direct=${id}]` }])).toBe('report');
    expect(
      modeOf([
        { role: 'user', content: `[fake:direct=${id}]` },
        { role: 'assistant', content: '[fake:report]' },
      ]),
    ).toBe('direct');
  });

  it('hold: stalls at once', () => {
    expect(attemptStep(body('x [fake:hold]', []))).toEqual({ kind: 'stall' });
  });

  it('repeats a step that hit the start race', () => {
    const b = body('Verify [fake:hang]', ["Unknown tool 'koinos.get'"]);
    expect(JSON.stringify(attemptStep(b))).toContain('koinos.get');
  });

  it('report: get, checkpoint, report, then text', () => {
    const p = 'Verify [fake:report]';
    const r = ['[fake:report]', '{}'];
    expect(JSON.stringify(attemptStep(body(p, r)))).toContain('koinos.report');
    expect(attemptStep(body(p, [...r, '{}']))).toEqual({ kind: 'text', text: 'Done.' });
  });
});
