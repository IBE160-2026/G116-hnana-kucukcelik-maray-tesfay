// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CreateCourseForm } from "@/features/courses/components/create-course-form";

// Story 5.5, review H3: «Nytt kurs» reads the name from the form itself
// (FormData) at submit. A name set in the field before React sees it (typed
// or filled before hydration, seen in WebKit) must be the name that is
// submitted; before the fix the field showed the name but the controlled
// state was "" and the Course was refused as empty. The value is set with
// the native value setter and NO input event, so React's change path never
// runs. The Server Action is mocked; its validation and texts are unchanged.

const createCourse = vi.hoisted(() => vi.fn());
vi.mock("@/features/courses/actions", () => ({ createCourse }));

const nativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
const input = () => screen.getByLabelText("Nytt kurs") as HTMLInputElement;

beforeEach(() => {
  createCourse.mockReset().mockResolvedValue({ ok: true });
});
afterEach(cleanup);

describe("CreateCourseForm reads the name at submit (Story 5.5, H3)", () => {
  it("submits a name set without a change event (before hydration), then clears the field", async () => {
    render(<CreateCourseForm />);
    nativeValue.call(input(), "IBE160 Databaser");
    fireEvent.submit(input().closest("form")!);
    await waitFor(() => expect(createCourse).toHaveBeenCalledTimes(1));
    expect(createCourse).toHaveBeenCalledWith("IBE160 Databaser");
    await waitFor(() => expect(input().value).toBe(""));
  });

  it("the field has name=\"name\" and is uncontrolled (no value attribute from React)", () => {
    render(<CreateCourseForm />);
    expect(input().getAttribute("name")).toBe("name");
    expect(input().hasAttribute("value")).toBe(false);
  });

  it("normal typing still works", async () => {
    const user = userEvent.setup();
    render(<CreateCourseForm />);
    await user.type(input(), "Statistikk");
    await user.click(screen.getByRole("button", { name: "Opprett kurs" }));
    await waitFor(() => expect(createCourse).toHaveBeenCalledWith("Statistikk"));
  });

  it("a refused name keeps the field and shows the action's error unchanged", async () => {
    createCourse.mockResolvedValueOnce({ ok: false, error: "Kursnavnet kan ikke være tomt." });
    render(<CreateCourseForm />);
    fireEvent.submit(input().closest("form")!);
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Kursnavnet kan ikke være tomt.");
    expect(createCourse).toHaveBeenCalledWith("");
    expect(input().getAttribute("aria-invalid")).toBe("true");
  });
});
