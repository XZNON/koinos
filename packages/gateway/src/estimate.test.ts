import { describe, expect, it } from 'vitest';
import { estimateMicrousd, promptChars } from './estimate.js';

const route = {
  max_output_tokens: 1000,
  price_usd_per_mtok: { input: 1, output: 5 },
};

describe('estimate', () => {
  it('prompt chars is the length of JSON.stringify({messages, tools})', () => {
    const body = {
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
      model: 'x',
      stream: true,
    };
    expect(promptChars(body)).toBe(JSON.stringify({ messages: body.messages, tools: [] }).length);
  });
  it('INV-28 estimate = ceil(chars/4) x input + max_tokens x output', () => {
    const body = { messages: [], max_tokens: 200 };
    expect(estimateMicrousd(route, body)).toBe(Math.ceil(promptChars(body) / 4) * 1 + 200 * 5);
  });
  it('without max_tokens the route max_output_tokens is used', () => {
    const body = { messages: [] };
    expect(estimateMicrousd(route, body)).toBe(Math.ceil(promptChars(body) / 4) + 1000 * 5);
  });
  it('a zero-price route estimates 0', () => {
    expect(
      estimateMicrousd({ max_output_tokens: 10, price_usd_per_mtok: { input: 0, output: 0 } }, {}),
    ).toBe(0);
  });
  it('a per-call price is the estimate', () => {
    expect(estimateMicrousd({ price_usd_per_call: 0.002 }, {})).toBe(2_000);
  });
});
