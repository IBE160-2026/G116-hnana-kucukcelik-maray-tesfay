import { createServerClient } from "@supabase/ssr";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { updateSession } from "@/lib/supabase/proxy";
import {
  deleteTestUsers,
  signUpRandomUser,
  type TestUser,
} from "../helpers/supabase";

// Matrix row "Logged out": without a session cookie, protected routes
// redirect to /auth/login; the landing page and auth pages stay public.

const BASE = "http://localhost:3000";

async function run(path: string, cookie?: string) {
  const headers = cookie ? { cookie } : undefined;
  return updateSession(new NextRequest(new URL(path, BASE), { headers }));
}

function redirectTarget(res: Response): string | null {
  const location = res.headers.get("location");
  return location ? new URL(location).pathname : null;
}

describe("updateSession without a session", () => {
  it.each(["/courses", "/courses/123", "/protected"])(
    "redirects %s to /auth/login",
    async (path) => {
      const res = await run(path);
      expect(res.status).toBe(307);
      expect(redirectTarget(res)).toBe("/auth/login");
    },
  );

  it.each(["/", "/auth/login", "/auth/sign-up"])(
    "does not redirect %s",
    async (path) => {
      const res = await run(path);
      expect(res.headers.get("location")).toBeNull();
      expect(res.status).toBe(200);
    },
  );

  it("does not treat look-alike paths such as /authx as public", async () => {
    const res = await run("/authx");
    expect(redirectTarget(res)).toBe("/auth/login");
  });
});

describe("updateSession with a session", () => {
  const created: string[] = [];
  let user: TestUser;
  let cookieHeader = "";

  beforeAll(async () => {
    user = await signUpRandomUser("proxy");
    created.push(user.id);
    const { data } = await user.client.auth.getSession();
    const session = data.session;
    if (!session) throw new Error("no session after sign-up");

    // Let @supabase/ssr serialise the session into its own cookie format.
    const jar = new Map<string, string>();
    const ssr = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      {
        cookies: {
          getAll: () => [...jar].map(([name, value]) => ({ name, value })),
          setAll: (cookies) => {
            for (const { name, value } of cookies) {
              if (value) jar.set(name, value);
              else jar.delete(name);
            }
          },
        },
      },
    );
    const { error } = await ssr.auth.setSession({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
    });
    if (error) throw new Error(`setSession failed: ${error.code}`);
    expect(jar.size).toBeGreaterThan(0);
    cookieHeader = [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
  });

  afterAll(async () => {
    await deleteTestUsers(created);
  });

  it("does not redirect /courses for a logged-in user", async () => {
    const res = await run("/courses", cookieHeader);
    expect(res.headers.get("location")).toBeNull();
    expect(res.status).toBe(200);
  });
});
