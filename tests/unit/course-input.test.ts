import { describe, expect, it } from "vitest";
import {
  MESSAGE_NAME_EMPTY,
  MESSAGE_NAME_TOO_LONG,
  isCourseId,
  parseCourseName,
  sortCourses,
  type Course,
} from "@/features/courses/course-input";

describe("parseCourseName", () => {
  it("accepts a normal name", () => {
    expect(parseCourseName("IBE160")).toEqual({ ok: true, data: "IBE160" });
  });

  it("rejects an empty name", () => {
    expect(parseCourseName("")).toEqual({ ok: false, error: MESSAGE_NAME_EMPTY });
  });

  it("rejects a name of only spaces", () => {
    expect(parseCourseName("   \t ")).toEqual({
      ok: false,
      error: MESSAGE_NAME_EMPTY,
    });
  });

  it("rejects a missing or non-string name with the empty message", () => {
    expect(parseCourseName(undefined)).toEqual({
      ok: false,
      error: MESSAGE_NAME_EMPTY,
    });
    expect(parseCourseName(42)).toEqual({ ok: false, error: MESSAGE_NAME_EMPTY });
  });

  it("accepts exactly 100 characters", () => {
    const name = "a".repeat(100);
    expect(parseCourseName(name)).toEqual({ ok: true, data: name });
  });

  it("rejects 101 characters", () => {
    expect(parseCourseName("a".repeat(101))).toEqual({
      ok: false,
      error: MESSAGE_NAME_TOO_LONG,
    });
  });

  it("trims before checking the length and returns the trimmed name", () => {
    const name = "b".repeat(100);
    expect(parseCourseName(`  ${name}  `)).toEqual({ ok: true, data: name });
    expect(parseCourseName("  Matte 1 ")).toEqual({ ok: true, data: "Matte 1" });
  });
});

describe("isCourseId", () => {
  it("accepts a uuid", () => {
    expect(isCourseId("6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b")).toBe(true);
  });

  it("rejects anything else", () => {
    expect(isCourseId("not-a-uuid")).toBe(false);
    expect(isCourseId("")).toBe(false);
    expect(isCourseId(123)).toBe(false);
  });
});

describe("sortCourses", () => {
  let n = 0;
  const course = (name: string, created_at: string): Course => ({
    id: `id-${n++}`,
    name,
    created_at,
  });

  it("puts æ, ø, å after z", () => {
    const sorted = sortCourses([
      course("Åsmund", "2026-01-01T00:00:00Z"),
      course("Økonomi", "2026-01-01T00:00:00Z"),
      course("Zoologi", "2026-01-01T00:00:00Z"),
      course("Ærlig talt", "2026-01-01T00:00:00Z"),
      course("Biologi", "2026-01-01T00:00:00Z"),
    ]);
    expect(sorted.map((c) => c.name)).toEqual([
      "Biologi",
      "Zoologi",
      "Ærlig talt",
      "Økonomi",
      "Åsmund",
    ]);
  });

  it("ignores case, so 'algebra' sits next to 'Algebra'; ties oldest first", () => {
    const sorted = sortCourses([
      course("Biologi", "2026-01-01T00:00:00Z"),
      course("algebra", "2026-01-03T00:00:00Z"),
      course("Zoologi", "2026-01-01T00:00:00Z"),
      course("Algebra", "2026-01-02T00:00:00Z"),
    ]);
    expect(sorted.map((c) => c.name)).toEqual([
      "Algebra",
      "algebra",
      "Biologi",
      "Zoologi",
    ]);
  });

  it("keeps duplicate names, oldest first", () => {
    const older = course("IBE160", "2026-01-01T00:00:00Z");
    const newer = course("IBE160", "2026-02-01T00:00:00Z");
    expect(sortCourses([newer, older])).toEqual([older, newer]);
  });

  it("does not change the input array", () => {
    const input = [
      course("B", "2026-01-01T00:00:00Z"),
      course("A", "2026-01-01T00:00:00Z"),
    ];
    const copy = [...input];
    sortCourses(input);
    expect(input).toEqual(copy);
  });
});
