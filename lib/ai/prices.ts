// Claude prices in USD per million tokens, the single table behind
// ai_calls.cost_estimate_usd (NFR-8). Checked 2026-11-12. Haiku 5.5 costs
// more for the whole request once the prompt is above 100 K input tokens.

type Price = {
  inputPerMTok: number;
  outputPerMTok: number;
  /** Prices for the whole request when input_tokens is above `above`. */
  longContext?: { above: number; inputPerMTok: number; outputPerMTok: number };
};

export const PRICES: Readonly<Record<string, Price>> = {
  "claude-haiku-5-5": {
    inputPerMTok: 0.1,
    outputPerMTok: 0.5,
    longContext: { above: 100_000, inputPerMTok: 0.5, outputPerMTok: 2.5 },
  },
  "claude-sonnet-5-5": { inputPerMTok: 2, outputPerMTok: 10 },
};

// An unknown model is estimated at the most expensive price in the table, so
// the log never under-reports.
const FALLBACK: Price = PRICES["claude-sonnet-5-5"];

/** Estimated cost in USD, rounded to 6 decimals (numeric(12,6)). */
export function estimateCostUsd(
  model: string,
  inputTokens: number,
  outputTokens: number,
): number {
  const price = PRICES[model] ?? FALLBACK;
  const tier =
    price.longContext && inputTokens > price.longContext.above
      ? price.longContext
      : price;
  const usd =
    (inputTokens * tier.inputPerMTok + outputTokens * tier.outputPerMTok) /
    1_000_000;
  return Math.round(usd * 1_000_000) / 1_000_000;
}
