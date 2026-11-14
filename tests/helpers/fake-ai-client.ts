import type { AiClient } from "@/lib/ai/client";
import { fakeGenerationClient } from "./fake-generation-client";

// A fake Claude SDK client for the lib/ai call tests: the stream emits one
// snapshot, then finalMessage answers with `parsed_output` (or rejects).
// No real Claude calls.

export type FakeAiReply = {
  stop_reason?: string;
  stop_details?: unknown;
  parsed_output?: unknown;
  /** Rejects finalMessage with this, after the stream event. */
  reject?: unknown;
  usage?: { input_tokens: number; output_tokens: number };
};

export function fakeAiClient(reply: FakeAiReply) {
  const calls: Record<string, unknown>[] = [];
  const client = {
    messages: {
      stream: (params: Record<string, unknown>) => {
        calls.push(params);
        const snapshot = {
          stop_reason: reply.stop_reason ?? "end_turn",
          stop_details: reply.stop_details ?? null,
          usage: reply.usage ?? { input_tokens: 1000, output_tokens: 200 },
        };
        let listener: ((event: unknown, snap: unknown) => void) | null = null;
        return {
          on(event: string, cb: (event: unknown, snap: unknown) => void) {
            if (event === "streamEvent") listener = cb;
            return this;
          },
          async finalMessage() {
            listener?.({ type: "message_delta" }, snapshot);
            if (reply.reject) throw reply.reject;
            return { ...snapshot, parsed_output: reply.parsed_output ?? null };
          },
        };
      },
    },
  };
  return { client: client as unknown as AiClient, calls };
}

export const AI_TEST_IDS = {
  userId: "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b",
  documentId: "0b5f8a8e-3c1d-4e2f-9a6b-7c8d9e0f1a2b",
  jobId: "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f",
};

/** An AiCallContext with a fake db that records the ai_calls inserts. */
export function aiTestContext(client: AiClient | null) {
  const db = fakeGenerationClient({ respond: () => ({ data: null, error: null }) });
  return {
    ctx: { ...AI_TEST_IDS, db: db.client, client, now: () => 1_000 },
    aiCalls: () =>
      db.log
        .filter((c) => c.table === "ai_calls" && c.op === "insert")
        .map((c) => c.values as { outcome: string; job_id: string | null }),
  };
}
