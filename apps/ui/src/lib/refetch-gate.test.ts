import { describe, expect, it } from 'vitest';
import { createRefetchGate } from './refetch-gate.js';

describe('refetch gate', () => {
  it('reads once when the load finishes after a message event arrived early', () => {
    let reads = 0;
    const gate = createRefetchGate(() => (reads += 1));
    gate.signal();
    gate.signal();
    expect(reads).toBe(0);
    gate.setReady(true);
    expect(reads).toBe(1);
    gate.setReady(true);
    expect(reads).toBe(1);
  });

  it('reads at once when ready, and not when nothing was missed', () => {
    let reads = 0;
    const gate = createRefetchGate(() => (reads += 1));
    gate.setReady(true);
    expect(reads).toBe(0);
    gate.signal();
    expect(reads).toBe(1);
  });
});
