import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { observe, TAIL_MAX_BYTES } from './observe.js';

const lines = (events: unknown[]): Readable =>
  Readable.from([events.map((e) => JSON.stringify(e)).join('\n') + '\n']);

describe('observe', () => {
  it('keeps at most the last 8 KB of assistant text and counts the rest', async () => {
    const text = (s: string) => ({ type: 'text', part: { type: 'text', text: s } });
    const seen = await observe(lines([text('a'.repeat(20_000)), text('the end'), { usage: {} }]));
    expect(Buffer.byteLength(seen.tail)).toBeLessThanOrEqual(TAIL_MAX_BYTES);
    expect(seen.tail.endsWith('the end\n')).toBe(true);
    expect(seen.events).toBe(3);
  });

  it('ignores events that are not assistant text and survives non-JSON lines', async () => {
    const seen = await observe(Readable.from(['not json\n{"type":"step","name":"x"}\n']));
    expect(seen.tail).toBe('');
    expect(seen.events).toBe(2);
  });
});
