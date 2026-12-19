export interface TokenCounts {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

/**
 * US dollars per million tokens, which is also millionths of a dollar per
 * token. Checked on 2026-12-12 (prompts under 100K tokens).
 */
const PRICES: Record<
  string,
  { input: number; output: number; cacheRead: number; cacheWrite: number }
> = {
  'claude-haiku-5-5': {
    input: 0.1,
    output: 0.5,
    cacheRead: 0.01,
    cacheWrite: 0.125,
  },
  'claude-sonnet-5-5': {
    input: 2,
    output: 10,
    cacheRead: 0.1,
    cacheWrite: 2.5,
  },
};

/** Cost of a call in millionths of a US dollar, or null for a model not listed here. */
export function costMicroUsd(
  model: string,
  tokens: TokenCounts,
): number | null {
  const price = PRICES[model];
  if (!price) return null;
  return Math.round(
    tokens.inputTokens * price.input +
      tokens.outputTokens * price.output +
      tokens.cacheReadTokens * price.cacheRead +
      tokens.cacheWriteTokens * price.cacheWrite,
  );
}
