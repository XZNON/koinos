import { describe, expect, it } from 'vitest';
import { tapUsage, type Usage } from './usage.js';

const enc = new TextEncoder();
const source = (chunks: string[]): ReadableStream<Uint8Array> =>
  new ReadableStream({
    start(c) {
      for (const s of chunks) c.enqueue(enc.encode(s));
      c.close();
    },
  });

async function drain(
  chunks: string[],
  contentType = 'text/event-stream',
): Promise<{ out: string[]; usage: Usage | null; completed: boolean }> {
  let usage: Usage | null = null;
  let completed = false;
  const stream = tapUsage(source(chunks), contentType, (u, done) => {
    usage = u;
    completed = done;
  });
  const out: string[] = [];
  const dec = new TextDecoder();
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    out.push(dec.decode(value));
  }
  return { out, usage, completed };
}

const usageLine =
  'data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":5,"prompt_tokens_details":{"cached_tokens":4}}}\n\n';

describe('tapUsage', () => {
  it('forwards every chunk unchanged and reads usage from the final chunk', async () => {
    const chunks = [
      'data: {"choices":[{"delta":{"content":"a"}}]}\n\n',
      usageLine,
      'data: [DONE]\n\n',
    ];
    const r = await drain(chunks);
    expect(r.out).toEqual(chunks);
    expect(r.usage).toEqual({ promptTokens: 10, completionTokens: 5, cachedTokens: 4 });
    expect(r.completed).toBe(true);
  });
  it('missing usage gives null', async () => {
    const r = await drain(['data: {"choices":[]}\n\n', 'data: [DONE]\n\n']);
    expect(r.usage).toBeNull();
  });
  it('a data line split across chunks still parses', async () => {
    const r = await drain([usageLine.slice(0, 30), usageLine.slice(30)]);
    expect(r.usage?.promptTokens).toBe(10);
  });
  it('reads usage from a non-stream JSON body', async () => {
    const body = JSON.stringify({ choices: [], usage: { prompt_tokens: 3, completion_tokens: 2 } });
    const r = await drain([body.slice(0, 10), body.slice(10)], 'application/json');
    expect(r.usage).toEqual({ promptTokens: 3, completionTokens: 2, cachedTokens: 0 });
    expect(r.out.join('')).toBe(body);
  });
  it('a client cancel reports not completed', async () => {
    let seen: boolean | null = null;
    const stream = tapUsage(source([usageLine, usageLine]), 'text/event-stream', (_u, done) => {
      seen = done;
    });
    const reader = stream.getReader();
    await reader.read();
    await reader.cancel();
    expect(seen).toBe(false);
  });
});
