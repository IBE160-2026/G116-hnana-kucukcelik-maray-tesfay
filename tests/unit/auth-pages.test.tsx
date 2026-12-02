// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// Story 7.2 (spec 7.2 5.2, Decision 5): the login and sign-up pages have a
// main landmark with the form inside, and the title is a real h1 (axe's
// landmark-one-main, page-has-heading-one and region).

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: {} }) }));

import LoginPage from "@/app/auth/login/page";
import SignUpPage from "@/app/auth/sign-up/page";

afterEach(() => cleanup());

describe.each([
  ["/auth/login", LoginPage, "Logg inn"],
  ["/auth/sign-up", SignUpPage, "Registrer deg"],
])("%s", (_path, Page, title) => {
  it("one h1 with the title, inside the one main, with the form", () => {
    render(<Page />);
    const main = screen.getByRole("main");
    const headings = screen.getAllByRole("heading", { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0].textContent).toBe(title);
    expect(main.contains(headings[0])).toBe(true);
    expect(main.contains(screen.getByLabelText("E-post"))).toBe(true);
    expect(main.contains(screen.getByRole("button", { name: title }))).toBe(true);
  });
});
