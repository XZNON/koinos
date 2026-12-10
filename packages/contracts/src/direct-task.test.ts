import { describe, expect, it } from 'vitest';
import { DirectTaskInput } from './mcp.js';

const id = '0190a000-0000-7000-8000-000000000001';

describe('DirectTaskInput (07)', () => {
  it('stop needs attempt_no, so it is fenced', () => {
    expect(DirectTaskInput.safeParse({ task_id: id, action: 'stop' }).success).toBe(false);
    expect(DirectTaskInput.safeParse({ task_id: id, action: 'stop', attempt_no: 2 }).success).toBe(
      true,
    );
  });
  it('restart needs no attempt_no', () => {
    expect(DirectTaskInput.safeParse({ task_id: id, action: 'restart' }).success).toBe(true);
  });
});
