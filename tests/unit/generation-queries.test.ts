import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getGroundingSummary, listFlashcards } from "@/features/generation/queries";
import { badgeStateFor } from "@/features/material";
import type { GenerationClient } from "@/features/generation/start";
import { fakeGenerationClient, type GenCall, type GenResponse } from "../helpers/fake-generation-client";

// Story 2.5 review pass 1 (V7, V8): getGroundingSummary's error path and
// the stale-job rule behind "Ikke sjekket" in the list queries, with a fake
// user-session client. No database.

const USER = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const DOCUMENT = "0b5f8a8e-3c1d-4e2f-9a6b-7c8d9e0f1a2b";
const JOB = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

const client = (respond: (call: GenCall) => GenResponse) => {
  const fake = fakeGenerationClient({ respond });
  return { client: fake.client as unknown as GenerationClient, log: fake.log };
};

const logged = () =>
  vi.mocked(console.info).mock.calls.map((args) => JSON.parse(String(args[0])) as Record<string, unknown>);

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("getGroundingSummary (V7)", () => {
  const ok = (over: { counts?: number[]; countError?: string; jobError?: boolean; lang?: string } = {}) => {
    let countIndex = 0;
    return (call: GenCall): GenResponse => {
      if (call.table === "generation_jobs") {
        return over.jobError ? { error: { code: "XX000" } } : { data: { output_language: over.lang ?? "nb" } };
      }
      if (call.table === "documents") return { data: { detected_language: "nb" } };
      if (over.countError === call.table) return { error: { code: "XX000" } };
      return { count: (over.counts ?? [1, 0, 2, 0])[countIndex++] ?? 0 };
    };
  };

  it("sums the unverified head counts of the four tables; questions name only id", async () => {
    const { client: c, log } = client(ok());
    expect(await getGroundingSummary(c, { documentId: DOCUMENT, jobId: JOB, userId: USER })).toEqual({
      unverified: 3,
    });
    const counts = log.filter((call) => call.head);
    expect(counts.map((call) => call.table)).toEqual(["summary_points", "key_concepts", "flashcards", "questions"]);
    for (const call of counts) expect(call.columns).toBe("id");
    expect(logged()).toEqual([]);
  });

  it("a job read error → null, one log line with exactly the ids", async () => {
    const { client: c } = client(ok({ jobError: true }));
    expect(await getGroundingSummary(c, { documentId: DOCUMENT, jobId: JOB, userId: USER })).toBeNull();
    expect(logged()).toEqual([
      { event: "grounding_summary_failed", userId: USER, documentId: DOCUMENT, jobId: JOB },
    ]);
  });

  it("a count error → null, one log line with exactly the ids (userId null when not given)", async () => {
    const { client: c } = client(ok({ countError: "flashcards" }));
    expect(await getGroundingSummary(c, { documentId: DOCUMENT, jobId: JOB })).toBeNull();
    const lines = logged();
    expect(lines).toHaveLength(1);
    expect(Object.keys(lines[0]).sort()).toEqual(["documentId", "event", "jobId", "userId"]);
    expect(lines[0]).toEqual({
      event: "grounding_summary_failed",
      userId: null,
      documentId: DOCUMENT,
      jobId: JOB,
    });
  });

  it("a language-gated job → null without counting or logging", async () => {
    const { client: c, log } = client(ok({ lang: "en" }));
    expect(await getGroundingSummary(c, { documentId: DOCUMENT, jobId: JOB, userId: USER })).toBeNull();
    expect(log.some((call) => call.head)).toBe(false);
    expect(logged()).toEqual([]);
  });
});

describe("jobEnded in the list queries (V8)", () => {
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

  async function cardFor(job: { status: string; heartbeat_at: string }) {
    const { client: c } = client((call) => {
      if (call.table === "flashcards") {
        return {
          data: [
            {
              id: "c1",
              generation_job_id: JOB,
              position: 0,
              front: "F",
              back: "B",
              source_pages: [1],
              verification_status: "pending",
              unverified_reason: null,
              edited_by_user: false,
            },
          ],
        };
      }
      if (call.table === "generation_jobs") {
        return { data: [{ id: JOB, output_language: "nb", ...job }] };
      }
      return { data: null };
    });
    const [card] = await listFlashcards(c, DOCUMENT);
    return card;
  }

  it("a fresh running or queued job → not ended → Sjekkes", async () => {
    for (const status of ["running", "queued"]) {
      const card = await cardFor({ status, heartbeat_at: minutesAgo(1) });
      expect(card.jobEnded, status).toBe(false);
      expect(badgeStateFor(card.verificationStatus, card.jobEnded, card.editedByUser).state).toBe("checking");
    }
  });

  it("a stale running or queued job (heartbeat older than 6 minutes) → ended → Ikke sjekket, no edited line", async () => {
    for (const status of ["running", "queued"]) {
      const card = await cardFor({ status, heartbeat_at: minutesAgo(7) });
      expect(card.jobEnded, status).toBe(true);
      expect(badgeStateFor(card.verificationStatus, card.jobEnded, card.editedByUser)).toEqual({
        state: "not_checked",
        editedLine: false,
      });
    }
  });

  it("a completed or failed job → ended", async () => {
    for (const status of ["completed", "failed"]) {
      expect((await cardFor({ status, heartbeat_at: minutesAgo(1) })).jobEnded, status).toBe(true);
    }
  });
});
