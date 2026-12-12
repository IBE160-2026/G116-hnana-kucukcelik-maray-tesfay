import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  deleteTestUsers,
  signUpRandomUser,
  userClient,
  type TestUser,
} from "../helpers/supabase";

// Isolation test for public.profiles (FR3, AD-15): User B must not be able to
// read or write User A's row through the normal user-session client.

const created: string[] = [];
let userA: TestUser;
let userB: TestUser;
// User A's row as read by A before B's attempts; must stay unchanged.
let rowA: { user_id: string; created_at: string };

async function readRowA() {
  const { data, error } = await userA.client
    .from("profiles")
    .select("user_id, created_at")
    .eq("user_id", userA.id);
  expect(error).toBeNull();
  return data ?? [];
}

beforeAll(async () => {
  userA = await signUpRandomUser("isolation");
  created.push(userA.id);
  userB = await signUpRandomUser("isolation");
  created.push(userB.id);
  const rows = await readRowA();
  expect(rows).toHaveLength(1);
  rowA = rows[0];
});

afterAll(async () => {
  await deleteTestUsers(created);
});

describe("profiles isolation", () => {
  it("creates a profile row for a new user, readable by its owner", async () => {
    const { data, error } = await userA.client
      .from("profiles")
      .select("user_id")
      .eq("user_id", userA.id);
    expect(error).toBeNull();
    expect(data).toHaveLength(1);
  });

  it("user B cannot select user A's row", async () => {
    const { data, error } = await userB.client
      .from("profiles")
      .select("user_id")
      .eq("user_id", userA.id);
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it("user B sees only their own row when selecting everything", async () => {
    const { data, error } = await userB.client.from("profiles").select("user_id");
    expect(error).toBeNull();
    expect(data).toEqual([{ user_id: userB.id }]);
  });

  it("user B cannot update user A's row", async () => {
    const { data, error } = await userB.client
      .from("profiles")
      .update({ created_at: new Date(0).toISOString() })
      .eq("user_id", userA.id)
      .select();
    expect(error).toBeNull();
    expect(data).toEqual([]);
    expect(await readRowA()).toEqual([rowA]);
  });

  it("user B cannot insert a row with user A's user_id", async () => {
    const { error } = await userB.client
      .from("profiles")
      .insert({ user_id: userA.id });
    // authenticated has no insert privilege (rows come from the auth
    // trigger), so this fails with a permission error.
    expect(error).not.toBeNull();
    expect(error?.code).toBe("42501");
    expect(await readRowA()).toEqual([rowA]);
  });

  it("user B cannot delete user A's row", async () => {
    const { error } = await userB.client
      .from("profiles")
      .delete()
      .eq("user_id", userA.id);
    // authenticated has no delete privilege: permission error.
    expect(error).not.toBeNull();
    expect(error?.code).toBe("42501");
    expect(await readRowA()).toEqual([rowA]);
  });
});

describe("profiles without a session (anon)", () => {
  it("an unauthenticated client cannot read any profile", async () => {
    const { data, error } = await userClient()
      .from("profiles")
      .select("user_id");
    // anon has no grant on profiles: a permission error, never an empty
    // RLS result (which would hide a dropped `revoke all … from anon`).
    expect(error?.code).toBe("42501");
    expect(data).toBeNull();
  });

  it("an unauthenticated client cannot insert a profile", async () => {
    const { error } = await userClient()
      .from("profiles")
      .insert({ user_id: userA.id });
    expect(error).not.toBeNull();
    expect(error?.code).toBe("42501");
    expect(await readRowA()).toEqual([rowA]);
  });
});
