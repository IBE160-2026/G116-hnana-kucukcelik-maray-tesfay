// Claude prices in USD per million tokens, the single table behind
// ai_calls.cost_estimate_usd (NFR-8). Checked 2026-11-12; prompt-cache prices
// added and checked against platform.claude.com/docs/en/about-claude/pricing
// on 2026-12-01 (Story 6.1, spec 6 Decision 11):
// - claude-haiku-5-5: input $0.10, 5-minute cache write $0.125, cache read
//   $0.01, output $0.50; for prompts over 100,000 tokens $0.50 / $0.625 /
//   $0.05 / $2.50. "A request's prompt length counts all of its input tokens,
//   including cache reads and cache writes."
// - claude-sonnet-5-5: input $2, 5-minute cache write $2.50, cache read
//   $0.10 (0.05x), output $10; no long-context tier.
// Only the 5-minute cache TTL is used (cache_control: { type: "ephemeral" }).

type Tier = {
  inputPerMTok: number;
  outputPerMTok: number;
  /** 5-minute cache write. */
  cacheWritePerMTok: number;
  /** Cache hit (read). */
  cacheReadPerMTok: number;
};

type Price = Tier & {
  /** Prices for the whole request when the prompt is above `above` tokens. */
  longContext?: Tier & { above: number };
};

export const PRICES: Readonly<Record<string, Price>> = {
  "claude-haiku-5-5": {
    inputPerMTok: 0.1,
    outputPerMTok: 0.5,
    cacheWritePerMTok: 0.125,
    cacheReadPerMTok: 0.01,
    longContext: {
      above: 100_000,
      inputPerMTok: 0.5,
      outputPerMTok: 2.5,
      cacheWritePerMTok: 0.625,
      cacheReadPerMTok: 0.05,
    },
  },
  "claude-sonnet-5-5": {
    inputPerMTok: 2,
    outputPerMTok: 10,
    cacheWritePerMTok: 2.5,
    cacheReadPerMTok: 0.1,
  },
};

// An unknown model is estimated at the most expensive price in the table, so
// the log never under-reports.
const FALLBACK: Price = PRICES["claude-sonnet-5-5"];

/** Prompt-cache tokens of a request (absent: no caching). */
export type CacheTokens = { creation?: number; read?: number };

/**
 * Estimated cost in USD, rounded to 6 decimals (numeric(12,6)).
 * `inputTokens` are the uncached input tokens (usage.input_tokens); cache
 * writes and reads are billed at their own prices, and the long-context tier
 * is chosen on the whole prompt (uncached + cache writes + cache reads).
 */
export function estimateCostUsd(
  model: string,
  inputTokens: number,
  outputTokens: number,
  cache: CacheTokens = {},
): number {
  const price = PRICES[model] ?? FALLBACK;
  const creation = cache.creation ?? 0;
  const read = cache.read ?? 0;
  const prompt = inputTokens + creation + read;
  const tier: Tier =
    price.longContext && prompt > price.longContext.above ? price.longContext : price;
  const usd =
    (inputTokens * tier.inputPerMTok +
      creation * tier.cacheWritePerMTok +
      read * tier.cacheReadPerMTok +
      outputTokens * tier.outputPerMTok) /
    1_000_000;
  return Math.round(usd * 1_000_000) / 1_000_000;
}
