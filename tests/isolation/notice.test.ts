import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  MESSAGE_NOTICE_REQUIRED,
  MESSAGE_SESSION_GONE,
  acknowledgeNoticeWith,
  getNoticeAck,
  requireNoticeAck,
} from "@/features/account/notice";
import {
  deleteTestUsers,
  signUpRandomUser,
  userClient,
  type TestUser,
} from "../helpers/supabase";

// Processing Notice acknowledgement (FR8) and its isolation (FR3, AD-15):
// the gate refuses until the student has acknowledged, the first time is
// kept, and User B can neither read nor set User A's acknowledgement.

const created: string[] = [];
let userA: TestUser;
let userB: TestUser;

async function readAckA() {
  const { data, error } = await userA.client
    .from("profiles")
    .select("user_id, processing_notice_ack_at")
    .eq("user_id", userA.id);
  expect(error).toBeNull();
  return data ?? [];
}

beforeAll(async () => {
  userA = await signUpRandomUser("notice");
  created.push(userA.id);
  userB = await signUpRandomUser("notice");
  created.push(userB.id);
});

afterAll(async () => {
  await deleteTestUsers(created);
});

describe("processing notice acknowledgement", () => {
  let firstAck: string;

  it("a new user has not acknowledged the notice", async () => {
    expect(await getNoticeAck(userA.client)).toBeNull();
    expect(await readAckA()).toEqual([
      { user_id: userA.id, processing_notice_ack_at: null },
    ]);
  });

  it("the gate refuses before the notice is acknowledged", async () => {
    expect(await requireNoticeAck(userA.client)).toEqual({
      ok: false,
      error: MESSAGE_NOTICE_REQUIRED,
    });
  });

  it("acknowledging sets the time", async () => {
    const before = Date.now();
    const result = await acknowledgeNoticeWith(userA.client);
    if (!result.ok) throw new Error(`acknowledge failed: ${result.error}`);
    firstAck = result.data.acknowledgedAt;
    const at = Date.parse(firstAck);
    expect(at).toBeGreaterThanOrEqual(before - 60_000);
    expect(at).toBeLessThanOrEqual(Date.now() + 60_000);
    expect(await getNoticeAck(userA.client)).toBe(firstAck);
  });

  it("acknowledging twice keeps the first time", async () => {
    const result = await acknowledgeNoticeWith(userA.client);
    expect(result).toEqual({ ok: true, data: { acknowledgedAt: firstAck } });
    expect(await getNoticeAck(userA.client)).toBe(firstAck);
  });

  it("user A cannot clear or back-date their own acknowledgement", async () => {
    // The profiles_keep_notice_ack trigger keeps the first time.
    for (const value of [null, new Date(0).toISOString()]) {
      const { error } = await userA.client
        .from("profiles")
        .update({ processing_notice_ack_at: value })
        .eq("user_id", userA.id);
      expect(error).toBeNull();
      expect(await getNoticeAck(userA.client)).toBe(firstAck);
    }
  });

  it("the gate allows after the notice is acknowledged", async () => {
    expect(await requireNoticeAck(userA.client)).toEqual({ ok: true });
  });
});

describe("processing notice isolation", () => {
  it("user B does not see user A's acknowledgement", async () => {
    // A has acknowledged by now; B has not, and must not see A's value.
    expect(await getNoticeAck(userB.client)).toBeNull();
    expect(await requireNoticeAck(userB.client)).toEqual({
      ok: false,
      error: MESSAGE_NOTICE_REQUIRED,
    });
    const { data, error } = await userB.client
      .from("profiles")
      .select("processing_notice_ack_at")
      .eq("user_id", userA.id);
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it("user B cannot set or clear user A's acknowledgement", async () => {
    const rowA = await readAckA();
    expect(rowA[0]?.processing_notice_ack_at).not.toBeNull();
    for (const value of [null, new Date(0).toISOString()]) {
      const { data, error } = await userB.client
        .from("profiles")
        .update({ processing_notice_ack_at: value })
        .eq("user_id", userA.id)
        .select();
      expect(error).toBeNull();
      expect(data).toEqual([]);
    }
    expect(await readAckA()).toEqual(rowA);
  });
});

describe("processing notice time", () => {
  it("stores database time, ignoring a far-past value the client sends", async () => {
    // Runs after the isolation tests, which need B unacknowledged.
    const { data, error } = await userB.client
      .from("profiles")
      .update({ processing_notice_ack_at: new Date(0).toISOString() })
      .eq("user_id", userB.id)
      .select("processing_notice_ack_at");
    expect(error).toBeNull();
    const stored = data?.[0]?.processing_notice_ack_at;
    expect(stored).toBeTruthy();
    expect(Math.abs(Date.parse(stored!) - Date.now())).toBeLessThan(60_000);
  });
});

describe("processing notice without a session", () => {
  it("acknowledging writes nothing and asks to log in again", async () => {
    expect(await acknowledgeNoticeWith(userClient())).toEqual({
      ok: false,
      error: MESSAGE_SESSION_GONE,
    });
  });

  it("the gate asks to log in again", async () => {
    expect(await requireNoticeAck(userClient())).toEqual({
      ok: false,
      error: MESSAGE_SESSION_GONE,
    });
  });
});
