import type { SupabaseClient } from "@supabase/supabase-js";
import type { CallLog, FinalCall, ReservedCall } from "@/lib/ai";
import type { Database } from "@/lib/supabase/database.types";

// The ai_calls row of a Q&A call (spec 6 Decisions 3 and 9), through the two
// security definer RPCs bound to auth.uid(), with the user's own session.
// features/qa never imports the admin client. reserve_qa_call enforces the
// daily cap itself: admitted false means the cap was reached and no row was
// written. Logs carry the event and the error code only.

type QaDb = SupabaseClient<Database>;

function logCallLog(event: string, code?: string) {
  console.info(JSON.stringify({ event, kind: "qa", ...(code ? { code } : {}) }));
}

export function qaCallLog(client: QaDb): CallLog {
  return {
    async reserve(model) {
      const { data, error } = await client.rpc("reserve_qa_call", { p_model: model });
      if (error) {
        logCallLog("qa_reserve_failed", error.code);
        return null;
      }
      const row = (data ?? [])[0];
      if (!row) {
        logCallLog("qa_reserve_failed");
        return null;
      }
      if (!row.admitted) return { admitted: false };
      if (!row.id || !row.created_at) {
        logCallLog("qa_reserve_failed");
        return null;
      }
      const reserved: ReservedCall = { id: row.id, createdAt: row.created_at };
      return { admitted: true, reserved };
    },
    async finish(reserved: ReservedCall, final: FinalCall) {
      const { error } = await client.rpc("finish_qa_call", {
        p_id: reserved.id,
        p_model: final.model,
        p_input_tokens: final.inputTokens,
        p_output_tokens: final.outputTokens,
        p_cache_creation_input_tokens: final.cacheCreationInputTokens,
        p_cache_read_input_tokens: final.cacheReadInputTokens,
        p_cost_estimate_usd: final.costEstimateUsd,
        p_duration_ms: final.durationMs,
        p_outcome: final.outcome,
      });
      if (error) logCallLog("qa_finish_failed", error.code);
    },
  };
}
