import { AuthRetryableFetchError } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  MESSAGE_GENERIC,
  acknowledgeNoticeWith,
  requireNoticeAck,
  type AccountClient,
} from "@/features/account/notice";

// The acknowledgeProcessingNotice Server Action revalidates only on success,
// and every database or network failure answers with the generic message.

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const { revalidatePath } = await import("next/cache");
const { createClient } = await import("@/lib/supabase/server");
const { acknowledgeProcessingNotice } = await import(
  "@/features/account/actions"
);

const ACK = "2026-11-05T10:00:00.000Z";
const loggedIn = { data: { user: { id: "user-1" } }, error: null };

type Answer = () => Promise<unknown>;

/**
 * A query chain: a chain that calls update() resolves to `update`, any other
 * chain (a read) resolves to `read`, at any terminal call.
 */
function chain(update: Answer, read: Answer) {
  let answer = read;
  const builder: Record<string, unknown> = {};
  for (const method of ["select", "eq", "is"]) {
    builder[method] = () => builder;
  }
  builder.update = () => {
    answer = update;
    return builder;
  };
  builder.maybeSingle = () => answer();
  builder.then = (
    resolve: (v: unknown) => unknown,
    reject: (e: unknown) => unknown,
  ) => answer().then(resolve, reject);
  return builder;
}

const empty: Answer = async () => ({ data: [], error: null });

function fakeClient(options: {
  getUser?: Answer;
  /** Answers both the update and the read, unless they are given. */
  query?: Answer;
  update?: Answer;
  read?: Answer;
}): AccountClient {
  const update = options.update ?? options.query ?? empty;
  const read = options.read ?? options.query ?? empty;
  return {
    auth: { getUser: options.getUser ?? (async () => loggedIn) },
    from: () => chain(update, read),
  } as unknown as AccountClient;
}

const dbError = async () => ({
  data: null,
  error: { code: "XX000", message: "raw" },
});
const networkError = async () => {
  throw new TypeError("fetch failed");
};

const createClientMock = vi.mocked(createClient);
const revalidateMock = vi.mocked(revalidatePath);

beforeEach(() => {
  createClientMock.mockReset();
  revalidateMock.mockReset();
});

describe("acknowledgeProcessingNotice", () => {
  it("revalidates /courses (layout) after a successful acknowledgement", async () => {
    createClientMock.mockResolvedValue(
      fakeClient({
        query: async () => ({
          data: [{ processing_notice_ack_at: ACK }],
          error: null,
        }),
      }) as never,
    );

    expect(await acknowledgeProcessingNotice()).toEqual({
      ok: true,
      data: { acknowledgedAt: ACK },
    });
    expect(revalidateMock).toHaveBeenCalledTimes(1);
    expect(revalidateMock).toHaveBeenCalledWith("/courses", "layout");
  });

  it("does not revalidate when the acknowledgement fails", async () => {
    createClientMock.mockResolvedValue(fakeClient({ query: dbError }) as never);

    expect(await acknowledgeProcessingNotice()).toEqual({
      ok: false,
      error: MESSAGE_GENERIC,
    });
    expect(revalidateMock).not.toHaveBeenCalled();
  });

  it("returns the generic message when createClient rejects", async () => {
    createClientMock.mockRejectedValue(new Error("no cookies"));

    expect(await acknowledgeProcessingNotice()).toEqual({
      ok: false,
      error: MESSAGE_GENERIC,
    });
    expect(revalidateMock).not.toHaveBeenCalled();
  });
});

describe("notice logic on failure", () => {
  const generic = { ok: false, error: MESSAGE_GENERIC };

  it("maps a database error to the generic message", async () => {
    const client = fakeClient({ query: dbError });
    expect(await acknowledgeNoticeWith(client)).toEqual(generic);
    expect(await requireNoticeAck(client)).toEqual(generic);
  });

  it("maps a thrown network error to the generic message", async () => {
    const client = fakeClient({ query: networkError });
    expect(await acknowledgeNoticeWith(client)).toEqual(generic);
    expect(await requireNoticeAck(client)).toEqual(generic);
  });

  it("treats a network error in the user check as generic, not as logged out", async () => {
    const client = fakeClient({
      getUser: async () => ({
        data: { user: null },
        error: new AuthRetryableFetchError("fetch failed", 0),
      }),
    });
    expect(await acknowledgeNoticeWith(client)).toEqual(generic);
    expect(await requireNoticeAck(client)).toEqual(generic);
  });

  it("answers generic when nothing was written and nothing is stored", async () => {
    // The update hits no row and the follow-up read finds no profile.
    const client = fakeClient({
      update: empty,
      read: async () => ({ data: null, error: null }),
    });
    expect(await acknowledgeNoticeWith(client)).toEqual(generic);
  });

  it("answers generic when nothing was written and the read fails", async () => {
    const client = fakeClient({ update: empty, read: dbError });
    expect(await acknowledgeNoticeWith(client)).toEqual(generic);
  });
});

describe("acknowledging when already acknowledged", () => {
  it("answers ok with the stored time after a zero-row update", async () => {
    const client = fakeClient({
      update: empty,
      read: async () => ({
        data: { processing_notice_ack_at: ACK },
        error: null,
      }),
    });
    expect(await acknowledgeNoticeWith(client)).toEqual({
      ok: true,
      data: { acknowledgedAt: ACK },
    });
  });
});
