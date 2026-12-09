/** Token estimate of 08 §2: `ceil(chars / 4)`. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export const DEFAULT_CONTEXT_TOKENS = 32_000;
