import {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  AuthenticationError,
  InternalServerError,
  PermissionDeniedError,
  RateLimitError,
} from "@anthropic-ai/sdk";

// Why a call failed, as a code (the Norwegian text lives in
// features/generation/messages.ts), plus the ai_calls outcome.

export type AiFailureReason =
  | "busy"
  | "timeout"
  | "config"
  | "refusal"
  | "max_tokens"
  | "invalid_output"
  | "unknown";

export type AiOutcome =
  | "success"
  | "error"
  | "refusal"
  | "max_tokens"
  | "invalid_output";

/**
 * Maps an error thrown by the SDK (after its own retry) to a reason,
 * most-specific class first.
 */
export function reasonForError(error: unknown): AiFailureReason {
  if (error instanceof RateLimitError) return "busy";
  // 5xx, incl. 529 overloaded_error.
  if (error instanceof InternalServerError) return "busy";
  if (error instanceof AuthenticationError) return "config";
  if (error instanceof PermissionDeniedError) return "config";
  if (error instanceof APIConnectionTimeoutError) return "timeout";
  if (error instanceof APIConnectionError) return "timeout";
  if (error instanceof APIError) return "unknown";
  return "unknown";
}

/** Safe, content-free details of an error for the logs (never the message). */
export function describeError(error: unknown): {
  errorClass: string;
  status?: number;
  type?: string;
} {
  if (error instanceof APIError) {
    return {
      errorClass: error.constructor.name,
      status: typeof error.status === "number" ? error.status : undefined,
      type: error.type ?? undefined,
    };
  }
  return { errorClass: error instanceof Error ? error.constructor.name : typeof error };
}
