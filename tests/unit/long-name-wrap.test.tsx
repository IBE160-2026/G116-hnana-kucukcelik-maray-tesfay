// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CourseList } from "@/features/courses/components/course-list";
import { DeleteCourseDialog } from "@/features/courses/components/delete-course-dialog";
import { RenameCourseDialog } from "@/features/courses/components/rename-course-dialog";
import { DeleteDocumentDialog } from "@/features/documents/components/delete-document-dialog";

// Story 5.5 (5.3, review V1 = E7, H2): long, unbroken Course and Document
// names must wrap in the three dialogs and in the Course list instead of
// widening them past the screen. jsdom cannot measure layout, so this checks
// the classes that make them wrap: min-w-0 on the dialog's grid item (the
// header or the form) and break-words on the text carrying the name; min-w-0
// on the Course link in the list's flex row. The real overflow is measured
// at 360, 768 and 1400 px by tests/e2e/mobile-layout.spec.ts. The Server
// Actions are mocked (nothing is submitted here).

vi.mock("@/features/courses/actions", () => ({ deleteCourse: vi.fn(), renameCourse: vi.fn() }));
vi.mock("@/features/documents/actions", () => ({ deleteDocument: vi.fn() }));

const LONG = `IBE160_${"Databaser_og_datamodellering_".repeat(3)}2026`;
const COURSE = { id: "c1", name: LONG, created_at: "2026-11-30T00:00:00Z" };

afterEach(cleanup);

const classes = (el: Element) => el.className.split(/\s+/);

describe("long names wrap (Story 5.5)", () => {
  it("delete Course: header min-w-0, title break-words", async () => {
    render(<DeleteCourseDialog course={COURSE} />);
    await userEvent.click(screen.getByRole("button", { name: /^Slett/ }));
    const dialog = await screen.findByRole("alertdialog");
    const title = within(dialog).getByRole("heading", { name: `Slette kurset «${LONG}»?` });
    expect(classes(title)).toContain("break-words");
    expect(classes(title.parentElement!)).toContain("min-w-0");
    expect(title.parentElement!.parentElement).toBe(dialog);
  });

  it("delete Document: header min-w-0, title break-words", async () => {
    render(<DeleteDocumentDialog document={{ id: "d1", file_name: `${LONG}.pdf` }} />);
    await userEvent.click(screen.getByRole("button", { name: /^Slett/ }));
    const dialog = await screen.findByRole("alertdialog");
    const title = within(dialog).getByRole("heading", { name: `Slette dokumentet «${LONG}.pdf»?` });
    expect(classes(title)).toContain("break-words");
    expect(classes(title.parentElement!)).toContain("min-w-0");
    expect(title.parentElement!.parentElement).toBe(dialog);
  });

  it("rename Course: the form (the dialog's grid item) min-w-0, the description break-words", async () => {
    render(<RenameCourseDialog course={COURSE} />);
    await userEvent.click(screen.getByRole("button", { name: /^Endre navn/ }));
    const dialog = await screen.findByRole("dialog");
    const description = within(dialog).getByText(`Gi kurset «${LONG}» et nytt navn.`);
    expect(classes(description)).toContain("break-words");
    const form = description.closest("form")!;
    expect(classes(form)).toContain("min-w-0");
    expect(form.parentElement).toBe(dialog);
  });

  it("the Course list: the link may shrink in the sm: row and wraps", () => {
    render(<CourseList courses={[COURSE]} />);
    const link = screen.getByRole("link", { name: LONG });
    expect(classes(link)).toEqual(expect.arrayContaining(["min-w-0", "break-words"]));
  });
});
