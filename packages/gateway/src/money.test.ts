import { describe, expect, it } from 'vitest';
import { callCostMicrousd, usdToMicrousd } from './money.js';

describe('usdToMicrousd', () => {
  it('converts exact decimal strings without floats', () => {
    expect(usdToMicrousd('0.01')).toBe(10_000);
    expect(usdToMicrousd('0.50')).toBe(500_000);
    expect(usdToMicrousd('5')).toBe(5_000_000);
    expect(usdToMicrousd('0.000001')).toBe(1);
  });
  it('rejects negatives, more than 6 decimals and non-numbers', () => {
    for (const bad of ['-1', '0.0000001', 'abc', '', '1e3', '1.', '.5'])
      expect(() => usdToMicrousd(bad)).toThrow();
  });
});

describe('callCostMicrousd', () => {
  const price = { input: 0.1, output: 0.5, cached_input: 0.01 };
  it('INV-28 cost is ceil(tokens x price per Mtok) in micro-USD', () => {
    expect(callCostMicrousd({ price, promptTokens: 1_000_000, completionTokens: 0 })).toBe(100_000);
    expect(callCostMicrousd({ price, promptTokens: 1, completionTokens: 1 })).toBe(1);
    expect(callCostMicrousd({ price, promptTokens: 0, completionTokens: 0 })).toBe(0);
  });
  it('cached input tokens use cached_input when the route has it, else the input price', () => {
    expect(
      callCostMicrousd({
        price,
        promptTokens: 1_000_000,
        cachedTokens: 1_000_000,
        completionTokens: 0,
      }),
    ).toBe(10_000);
    expect(
      callCostMicrousd({
        price: { input: 0.1, output: 0.5 },
        promptTokens: 1_000_000,
        cachedTokens: 1_000_000,
        completionTokens: 0,
      }),
    ).toBe(100_000);
  });
  it('a per-call price is charged once', () => {
    expect(callCostMicrousd({ perCall: 0.002, promptTokens: 5, completionTokens: 5 })).toBe(2_000);
  });
});
