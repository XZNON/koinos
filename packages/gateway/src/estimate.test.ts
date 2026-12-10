import { describe, expect, it } from 'vitest';
import { estimateMicrousd, estimateSystemOneMicrousd, promptChars } from './estimate.js';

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
  it('a systemone estimate is ceil(len(JSON(questions))/4) x input + max_output_tokens x output', () => {
    const questions = [{ id: 'a', prompt: 'p', options: ['x', 'y'] }];
    const r = { max_output_tokens: 512, price_usd_per_mtok: { input: 1, output: 5 } };
    expect(estimateSystemOneMicrousd(r, questions)).toBe(
      Math.ceil(JSON.stringify(questions).length / 4) + 512 * 5,
    );
    expect(estimateSystemOneMicrousd({ price_usd_per_call: 0.002 }, questions)).toBe(2_000);
  });
});
