import { describe, expect, it } from 'vitest';
import { attemptStep, modeOf, resetAttemptScript } from './attempt.js';

const tools = [
  {
    function: {
      name: 'execute',
      parameters: { properties: { code: {} }, required: ['code'] },
    },
  },
];
const body = (prompt: string, results: number) => ({
  tools,
  messages: [
    { role: 'user', content: prompt },
    ...Array.from({ length: results }, () => ({ role: 'tool', content: '{}' })),
  ],
});

describe('attempt script', () => {
  it('modeOf: report wins over hang, so a restart direction can redirect the task', () => {
    expect(modeOf([{ role: 'user', content: 'x [fake:hang]' }])).toBe('hang');
    expect(modeOf([{ role: 'user', content: '[fake:hang] notes: [fake:report] go on' }])).toBe(
      'report',
    );
    expect(modeOf([{ role: 'user', content: 'plain' }])).toBe('none');
  });

  it('a later attempt of a task that stalled once reports', () => {
    resetAttemptScript();
    const p = 'Verify [fake:hang] again';
    attemptStep(body(p, 2));
    expect(modeOf(body(p, 0).messages)).toBe('report');
    expect(JSON.stringify(attemptStep(body(p, 2)))).toContain('koinos.report');
  });

  it('hang: get, checkpoint, then stall', () => {
    const p = 'Verify [fake:hang]';
    expect(attemptStep(body(p, 0))).toMatchObject({ kind: 'tool' });
    expect(JSON.stringify(attemptStep(body(p, 1)))).toContain('koinos.checkpoint');
    expect(attemptStep(body(p, 2))).toEqual({ kind: 'stall' });
  });

  it('repeats a step that hit the start race', () => {
    const b = body('Verify [fake:hang]', 0);
    b.messages.push({ role: 'tool', content: "Unknown tool 'koinos.get'" });
    expect(JSON.stringify(attemptStep(b))).toContain('koinos.get');
  });

  it('report: get, checkpoint, report, then text', () => {
    const p = 'Verify [fake:report]';
    expect(JSON.stringify(attemptStep(body(p, 2)))).toContain('koinos.report');
    expect(attemptStep(body(p, 3))).toEqual({ kind: 'text', text: 'Done.' });
  });
});
