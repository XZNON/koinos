/** Money in integer micro-USD; prices are USD per million tokens, so a token costs `price` micro-USD. */
const USD = /^\d+(\.\d{1,6})?$/;

/** Exact decimal USD string to micro-USD. Rejects negatives, more than 6 decimals and non-numbers. */
export function usdToMicrousd(text: string): number {
  if (!USD.test(text)) throw new Error('Not a USD amount with at most 6 decimals');
  const [whole = '0', frac = ''] = text.split('.');
  return Number(BigInt(whole) * 1_000_000n + BigInt(frac.padEnd(6, '0')));
}

const SCALE = 1_000_000n;

/** A YAML price as an integer count of millionths of a micro-USD per token. */
function scaled(price: number): bigint {
  return BigInt(price.toFixed(6).replace('.', ''));
}

export interface TokenPrice {
  input: number;
  output: number;
  cached_input?: number | undefined;
}

export interface CostInput {
  price?: TokenPrice | undefined;
  /** Flat price in USD per call (08 §5); used instead of `price` when set. */
  perCall?: number | undefined;
  promptTokens: number;
  cachedTokens?: number | undefined;
  completionTokens: number;
}

/** `ceil(tokens x price)` in micro-USD; cached tokens use `cached_input` when present. */
export function callCostMicrousd(i: CostInput): number {
  if (i.perCall !== undefined) return usdToMicrousd(i.perCall.toFixed(6));
  const p = i.price;
  if (!p) return 0;
  const cached = Math.min(i.cachedTokens ?? 0, i.promptTokens);
  const total =
    BigInt(i.promptTokens - cached) * scaled(p.input) +
    BigInt(cached) * scaled(p.cached_input ?? p.input) +
    BigInt(i.completionTokens) * scaled(p.output);
  return Number((total + SCALE - 1n) / SCALE);
}
