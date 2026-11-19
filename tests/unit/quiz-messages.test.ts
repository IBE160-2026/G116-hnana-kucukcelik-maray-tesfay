import { describe, expect, it } from "vitest";
import { formatScore } from "@/features/quiz/format-score";
import {
  MESSAGE_ATTEMPT_FINISHED,
  MESSAGE_GENERIC,
  MESSAGE_QUESTION_NOT_FOUND,
  MESSAGE_QUIZ_GONE,
  MESSAGE_SESSION_GONE,
  MESSAGE_START_DOCUMENT_NOT_FOUND,
  MESSAGE_START_NO_QUESTIONS,
  MESSAGE_START_SESSION_GONE,
  answerErrorMessage,
  failureKindOf,
  questionHeading,
} from "@/features/quiz/messages";
import { firstUnanswered, questionNumber } from "@/features/quiz/order";

// The pure parts of the quiz (Story 3.2): the score line ("8,5 av 12",
// never toLocaleString), which Question is shown (the first unanswered one
// in position order, Decisions 9 and 12) and its number in "Spørsmål N av
// M", and the classification of a failed answer into retry / reload /
// login by SQLSTATE (Decision 11; the alreadyAnswered replay is not an
// error at all, see quiz-answer-action.test.ts).

describe("formatScore", () => {
  it.each([
    [8.5, 12, "8,5 av 12"],
    [8, 12, "8 av 12"],
    [0, 3, "0 av 3"],
    [3, 3, "3 av 3"],
    [0.5, 1, "0,5 av 1"],
    [10.0, 10, "10 av 10"],
    // numeric(5,1) as a float: rounded to one decimal.
    [2.4999999, 4, "2,5 av 4"],
    [7.0000001, 9, "7 av 9"],
  ])("%s of %s → %s", (score, total, text) => {
    expect(formatScore(score, total)).toBe(text);
  });

  it("does not depend on the runtime locale (no toLocaleString)", () => {
    const original = Number.prototype.toLocaleString;
    Number.prototype.toLocaleString = () => "LOCALE";
    try {
      expect(formatScore(8.5, 12)).toBe("8,5 av 12");
    } finally {
      Number.prototype.toLocaleString = original;
    }
  });
});

describe("question order", () => {
  const ids = ["q1", "q2", "q3", "q4"];

  it("a new attempt starts at the first Question", () => {
    expect(firstUnanswered(ids, new Set())).toBe("q1");
  });

  it("a reload skips the answered Questions, whatever order they were answered in", () => {
    expect(firstUnanswered(ids, new Set(["q1", "q2"]))).toBe("q3");
    expect(firstUnanswered(ids, new Set(["q2"]))).toBe("q1");
    // Answers of Questions that are no longer in the list are ignored.
    expect(firstUnanswered(ids, new Set(["old", "q1"]))).toBe("q2");
  });

  it("all answered, or an empty list → null", () => {
    expect(firstUnanswered(ids, new Set(ids))).toBeNull();
    expect(firstUnanswered([], new Set())).toBeNull();
  });

  it("N is the place in the Document's multiple-choice list", () => {
    expect(questionNumber(ids, "q1")).toBe(1);
    expect(questionNumber(ids, "q3")).toBe(3);
    expect(questionNumber(ids, "missing")).toBe(0);
    expect(questionHeading(3, 12)).toBe("Spørsmål 3 av 12");
  });
});

describe("answer error classification", () => {
  it.each([
    ["28000", MESSAGE_SESSION_GONE, "login"],
    ["P0002", MESSAGE_QUESTION_NOT_FOUND, "reload"],
    // B1: the Question was deleted by a regeneration between lookup and insert.
    ["23503", MESSAGE_QUESTION_NOT_FOUND, "reload"],
    ["55000", MESSAGE_ATTEMPT_FINISHED, "reload"],
    ["22023", MESSAGE_GENERIC, "retry"],
    ["42501", MESSAGE_GENERIC, "retry"],
    ["57014", MESSAGE_GENERIC, "retry"],
    [undefined, MESSAGE_GENERIC, "retry"],
  ])("SQLSTATE %s → %s (%s)", (code, message, kind) => {
    expect(answerErrorMessage(code)).toBe(message);
    expect(failureKindOf(message)).toBe(kind);
  });

  it("the other messages", () => {
    expect(failureKindOf(MESSAGE_QUIZ_GONE)).toBe("reload");
    expect(failureKindOf(MESSAGE_START_SESSION_GONE)).toBe("login");
    expect(failureKindOf(MESSAGE_START_NO_QUESTIONS)).toBe("retry");
    expect(failureKindOf(MESSAGE_START_DOCUMENT_NOT_FOUND)).toBe("retry");
  });
});

describe("Story 3.3: the short-answer texts and the capped class", () => {
  it("the exact Norwegian texts", async () => {
    const m = await import("@/features/quiz/messages");
    expect(m.EMPTY_QUIZ).toBe("Ingen spørsmål ennå.");
    expect(m.MESSAGE_START_NO_QUESTIONS).toBe("Dokumentet har ingen spørsmål ennå.");
    expect(m.MESSAGE_FEEDBACK_CAPPED).toBe("Du har brukt dagens 200 tilbakemeldinger. Prøv igjen i morgen.");
    expect(m.MESSAGE_EVALUATION_FAILED).toBe("Kunne ikke vurdere svaret ditt. Prøv igjen, eller hopp over.");
    expect(m.QUIZ_TEXT.evaluating).toBe("Vurderer svaret ditt …");
    expect(m.QUIZ_TEXT.slow).toBe("Dette tar litt lenger tid enn vanlig.");
    expect(m.QUIZ_TEXT.skip).toBe("Hopp over");
    expect(m.QUIZ_TEXT.noneAnswered).toBe("Ingen spørsmål ble besvart i dette forsøket.");
    expect(m.VERDICT_TEXT.partly_correct).toBe("Delvis riktig");
  });

  it("capped is its own class; a failed evaluation is a retry", async () => {
    const m = await import("@/features/quiz/messages");
    expect(failureKindOf(m.MESSAGE_FEEDBACK_CAPPED)).toBe("capped");
    expect(failureKindOf(m.MESSAGE_EVALUATION_FAILED)).toBe("retry");
  });

  it("the cap is 200 per Oslo day and a short answer at most 4000 characters", async () => {
    const cap = await import("@/features/quiz/cap");
    expect(cap.DAILY_FEEDBACK_CAP).toBe(200);
    expect(cap.ANSWER_MAX_LENGTH).toBe(4000);
    expect(cap.feedbackCapReached(199)).toBe(false);
    expect(cap.feedbackCapReached(200)).toBe(true);
  });

  it("a skipped Question counts as handled for the first unhandled one", () => {
    expect(firstUnanswered(["m1", "s1", "s2"], new Set(["m1", "s1"]))).toBe("s2");
    expect(questionNumber(["m1", "s1", "s2"], "s2")).toBe(3);
  });

  it("osloDayStart lives in lib/time and is re-exported by the generation cap", async () => {
    const time = await import("@/lib/time");
    const cap = await import("@/features/generation/cap");
    expect(cap.osloDayStart).toBe(time.osloDayStart);
    expect(time.osloDayStart(new Date("2026-11-19T23:30:00Z")).toISOString()).toBe("2026-11-19T23:00:00.000Z");
    expect(time.osloDayStart(new Date("2026-07-01T12:00:00Z")).toISOString()).toBe("2026-06-30T22:00:00.000Z");
  });
});
