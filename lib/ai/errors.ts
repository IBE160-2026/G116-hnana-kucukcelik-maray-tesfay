import {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  APIUserAbortError,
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
  /** Refused by the call's admission check (the feedback cap, Story 3.3); no call made. */
  | "capped"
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
  // An aborted request: only the feedback call passes an AbortSignal, its
  // hard 15 s limit on the whole stream (Story 3.3, Decision 7).
  if (error instanceof APIUserAbortError) return "timeout";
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
