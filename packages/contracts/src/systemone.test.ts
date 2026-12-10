import { describe, expect, it } from 'vitest';
import { SystemOneRequest } from './systemone.js';

const q = (id: string, options = ['a', 'b']) => ({ id, prompt: 'Which?', options });
const base = { workspace_id: '01900000-0000-7000-8000-000000000001', route: 'judgments.default' };

describe('SystemOneRequest', () => {
  it('accepts 1 to 5 questions', () => {
    expect(SystemOneRequest.safeParse({ ...base, questions: [q('1')] }).success).toBe(true);
  });
  it('rejects 0 or 6 questions, duplicate ids, 1 option, duplicate options and long prompts', () => {
    const bad = (questions: unknown) => SystemOneRequest.safeParse({ ...base, questions }).success;
    expect(bad([])).toBe(false);
    expect(bad(['1', '2', '3', '4', '5', '6'].map((i) => q(i)))).toBe(false);
    expect(bad([q('1'), q('1')])).toBe(false);
    expect(bad([q('1', ['a'])])).toBe(false);
    expect(bad([q('1', ['a', 'a'])])).toBe(false);
    expect(bad([{ ...q('1'), prompt: 'x'.repeat(12_001) }])).toBe(false);
  });
});
