import Anthropic from "@anthropic-ai/sdk";

// The only place the Claude client is created (AD-7). Server-only: reads
// ANTHROPIC_API_KEY and AI_MODEL from the environment.

export const DEFAULT_MODEL = "claude-haiku-5-5";

/** SDK request timeout per attempt, and one SDK retry. */
export const AI_TIMEOUT_MS = 150_000;
export const AI_MAX_RETRIES = 1;

/** The part of the SDK client the gateway uses; tests pass a fake. */
export type AiClient = Pick<Anthropic, "messages">;

/** The model to call: AI_MODEL, or the default. */
export function aiModel(): string {
  const model = process.env.AI_MODEL?.trim();
  return model ? model : DEFAULT_MODEL;
}

/** A Claude client, or null when ANTHROPIC_API_KEY is missing. */
export function createAiClient(): AiClient | null {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) return null;
  return new Anthropic({
    apiKey,
    timeout: AI_TIMEOUT_MS,
    maxRetries: AI_MAX_RETRIES,
  });
}

/** True when ANTHROPIC_API_KEY is set (its value is never returned). */
export function isAiConfigured(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
}
