import { describe, expect, it } from "vitest";
import { detectLanguage } from "@/features/documents/language";

// detectLanguage (FR7): a stopword heuristic over the stored text. Bokmål
// and Nynorsk are "nb"; unclear text falls back to "nb".

describe("detectLanguage", () => {
  it("Bokmål is nb", () => {
    expect(
      detectLanguage([
        "En entitet er noe vi ønsker å lagre informasjon om.",
        "Det er viktig at modellen ikke har overflødige attributter, og at den kan brukes av flere systemer.",
      ]),
    ).toBe("nb");
  });

  it("Nynorsk is nb", () => {
    expect(
      detectLanguage([
        "Eg veit ikkje kva dei meiner med dette, men det er berre ein modell.",
        "Korleis kan vi teikne ein datamodell frå eit krav? Det er ikkje vanskeleg.",
      ]),
    ).toBe("nb");
  });

  it("English is en", () => {
    expect(
      detectLanguage([
        "An entity is something that we want to store information about.",
        "It is important that the model does not have redundant attributes, and that it can be used by other systems.",
      ]),
    ).toBe("en");
  });

  it("numbers only, empty text or too little text is nb", () => {
    expect(detectLanguage(["1 2 3 4 5", "42 = 6 * 7"])).toBe("nb");
    expect(detectLanguage([])).toBe("nb");
    expect(detectLanguage(["", "   "])).toBe("nb");
    expect(detectLanguage(["the end"])).toBe("nb");
  });

  it("German is nb (not English)", () => {
    expect(
      detectLanguage([
        "Eine Entität ist etwas, über das wir Informationen speichern wollen.",
        "Es ist wichtig, dass das Modell keine überflüssigen Attribute hat und von anderen Systemen benutzt werden kann.",
      ]),
    ).toBe("nb");
  });

  it("a tie is nb", () => {
    expect(detectLanguage(["the and of og det er"])).toBe("nb");
  });

  it("mostly Norwegian with some English terms is nb", () => {
    expect(
      detectLanguage([
        "Vi bruker begrepet «separation of concerns» når vi deler opp koden, og det er en god vane som gjør at vi kan teste hver del for seg.",
      ]),
    ).toBe("nb");
  });
});
