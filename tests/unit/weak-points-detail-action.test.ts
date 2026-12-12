import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getWeakPointDetail } from "@/features/weak-points/detail-action";
import { MESSAGE_GENERIC, MESSAGE_NOT_FOUND, MESSAGE_SESSION_GONE } from "@/features/weak-points/messages";

// Story 3.4, Decision 2: the getWeakPointDetail Server Action with a fake
// user-session client. Only weak_point_detail is called, with the id only;
// its jsonb passes zod (unknown keys such as a model answer are stripped);
// 28000 → log in again, P0002 → not found, anything else → generic; no
// user → log in again; never throws; logs ids and the SQLSTATE only.

const createClientMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));

const QUESTION = "5b0f7c39-3d7a-4c43-9e83-1f6a3b5c2d10";
const USER = "a1b2c3d4-0000-4000-8000-000000000001";

const MC = {
  type: "multiple_choice",
  question: "Hemmelig spørsmålstekst?",
  options: ["A", "B", "C", "D"],
  correctOption: 0,
  explanation: "Forklaring.",
  chosenOption: 1,
  verdict: "incorrect",
  answeredAt: "2026-11-23T10:00:00+00:00",
};

const SA = {
  type: "short_answer",
  question: "Forklar?",
  answerText: "Mitt svar.",
  feedback: "Tilbakemelding.",
  verdict: "partly_correct",
  answeredAt: "2026-11-23T10:00:00+00:00",
};

let info: ReturnType<typeof vi.spyOn>;

function client(rpcResult: { data: unknown; error: { code?: string } | null }, user: unknown = { id: USER }) {
  const rpc = vi.fn(async () => rpcResult);
  createClientMock.mockResolvedValue({
    auth: { getUser: vi.fn(async () => ({ data: { user }, error: user ? null : { name: "AuthSessionMissingError" } })) },
    rpc,
  });
  return rpc;
}

beforeEach(() => {
  info = vi.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  createClientMock.mockReset();
});

describe("getWeakPointDetail", () => {
  it("multiple choice: calls weak_point_detail with the id only and returns the parsed detail", async () => {
    const rpc = client({ data: MC, error: null });
    expect(await getWeakPointDetail(QUESTION)).toEqual({ ok: true, data: MC });
    expect(rpc).toHaveBeenCalledWith("weak_point_detail", { p_question_id: QUESTION });
  });

  it("short answer: a model answer in the jsonb never reaches the client", async () => {
    client({ data: { ...SA, modelAnswer: "Modellsvar.", model_answer: "Modellsvar." }, error: null });
    const result = await getWeakPointDetail(QUESTION);
    expect(result).toEqual({ ok: true, data: SA });
    expect(JSON.stringify(result)).not.toContain("Modellsvar");
  });

  it.each([
    ["28000", MESSAGE_SESSION_GONE],
    ["P0002", MESSAGE_NOT_FOUND],
    ["42501", MESSAGE_GENERIC],
    [undefined, MESSAGE_GENERIC],
  ])("RPC error %s → its message, logged with ids and code only", async (code, message) => {
    client({ data: null, error: { code } });
    expect(await getWeakPointDetail(QUESTION)).toEqual({ ok: false, error: message });
    const logged = info.mock.calls.map((call: unknown[]) => String(call[0])).join("\n");
    expect(logged).toContain("weak_point_detail_failed");
    expect(logged).toContain(QUESTION);
  });

  it("an answer of the wrong shape is generic and logs no content", async () => {
    client({ data: { ...MC, verdict: "maybe" }, error: null });
    expect(await getWeakPointDetail(QUESTION)).toEqual({ ok: false, error: MESSAGE_GENERIC });
    const logged = info.mock.calls.map((call: unknown[]) => String(call[0])).join("\n");
    expect(logged).toContain("weak_point_detail_invalid_result");
    expect(logged).not.toContain("Hemmelig");
  });

  it("no user → log in again, without calling the RPC", async () => {
    const rpc = client({ data: MC, error: null }, null);
    expect(await getWeakPointDetail(QUESTION)).toEqual({ ok: false, error: MESSAGE_SESSION_GONE });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("an invalid id is refused before any client is created; a throw is generic", async () => {
    expect(await getWeakPointDetail("nope")).toEqual({ ok: false, error: MESSAGE_GENERIC });
    expect(createClientMock).not.toHaveBeenCalled();
    createClientMock.mockRejectedValue(new Error("boom"));
    expect(await getWeakPointDetail(QUESTION)).toEqual({ ok: false, error: MESSAGE_GENERIC });
  });
});
