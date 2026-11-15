import { describe, expect, it } from "vitest";
import {
  GROUNDING_STOPWORDS,
  GROUNDING_THRESHOLD,
  canGround,
  groundItems,
  groundingLanguageOf,
  significantTokens,
  tokensMatch,
  unverifiedReason,
} from "@/lib/ai/grounding";

// groundItems (lib/ai/grounding.ts, Story 2.5, FR19, AD-8, AD-15): the
// pure word-overlap check. No database, no network, no Claude call: every
// case here is plain data in, verdicts out.

const PAGES = [
  {
    page_number: 1,
    text: "Normaliseringen av databasen deler opp tabeller for å fjerne redundans.",
  },
  {
    page_number: 2,
    text: "En primærnøkkel identifiserer hver rad i tabellen entydig.",
  },
  {
    page_number: 3,
    text: "Referential integrity ensures that every foreign key points to an existing row.",
  },
];

describe("groundItems: verdicts", () => {
  it("a well-supported item → verified, no reason", () => {
    const [verdict] = groundItems(
      [{ id: "a", text: "Normalisering deler opp tabeller.", sourcePages: [1] }],
      PAGES,
      "nb",
    );
    expect(verdict).toEqual({ id: "a", status: "verified", reason: null });
  });

  it("a fabricated item → unverified with the page in the reason (nb)", () => {
    const [verdict] = groundItems(
      [{ id: "b", text: "Kvantefysikk forklarer sorte hull og galakser.", sourcePages: [2] }],
      PAGES,
      "nb",
    );
    expect(verdict).toEqual({
      id: "b",
      status: "unverified",
      reason: "Innholdet samsvarer ikke tydelig med teksten på side 2.",
    });
  });

  it("compares only with the cited pages, not the whole Document", () => {
    // Supported by page 1, but it cites page 2.
    const [verdict] = groundItems(
      [{ id: "c", text: "Normalisering fjerner redundans.", sourcePages: [2] }],
      PAGES,
      "nb",
    );
    expect(verdict.status).toBe("unverified");
  });

  it("inflected words count as matching (prefix stemming, decision 5)", () => {
    // "normalisering" vs. "normaliseringen", "tabell" vs. "tabeller".
    const [verdict] = groundItems(
      [{ id: "d", text: "Normalisering tabell", sourcePages: [1] }],
      PAGES,
      "nb",
    );
    expect(verdict.status).toBe("verified");
  });

  it("an item with no significant tokens → verified (nothing to check)", () => {
    const verdicts = groundItems(
      [
        { id: "e", text: "Hva er det?", sourcePages: [2] },
        { id: "f", text: "1NF", sourcePages: [2] },
        { id: "g", text: "", sourcePages: [2] },
      ],
      PAGES,
      "nb",
    );
    expect(verdicts.map((v) => v.status)).toEqual(["verified", "unverified", "verified"]);
    // "1NF" is one significant token (3 characters) that page 2 lacks.
  });

  it("the threshold is >= 0.5: one of two words matching is verified", () => {
    expect(GROUNDING_THRESHOLD).toBe(0.5);
    const [half, third] = groundItems(
      [
        // "identifiserer" matches, "sjiraff" does not: 1/2.
        { id: "h", text: "Hva identifiserer en sjiraff?", sourcePages: [2] },
        // 1 of 3: "rad" matches; "sjiraff", "elefant" do not.
        { id: "i", text: "rad sjiraff elefant", sourcePages: [2] },
      ],
      PAGES,
      "nb",
    );
    expect(half.status).toBe("verified");
    expect(third.status).toBe("unverified");
  });

  it("question words do not count (they never appear in the source)", () => {
    const [verdict] = groundItems(
      [{ id: "j", text: "Hva identifiserer en primærnøkkel?", sourcePages: [2] }],
      PAGES,
      "nb",
    );
    expect(verdict.status).toBe("verified");
  });

  it("a multi-page item compares with all its pages and names them all", () => {
    const [supported, flagged] = groundItems(
      [
        { id: "k", text: "Normalisering og primærnøkkel", sourcePages: [1, 2] },
        { id: "l", text: "Fotosyntese i planter", sourcePages: [1, 2] },
      ],
      PAGES,
      "nb",
    );
    expect(supported.status).toBe("verified");
    expect(flagged.reason).toBe("Innholdet samsvarer ikke tydelig med teksten på sidene 1 og 2.");
  });

  it("English: stopwords and reason text in English", () => {
    const verdicts = groundItems(
      [
        { id: "m", text: "What does referential integrity ensure?", sourcePages: [3] },
        { id: "n", text: "Photosynthesis happens in leaves.", sourcePages: [3] },
        { id: "o", text: "Photosynthesis happens in leaves.", sourcePages: [1, 2, 3] },
      ],
      PAGES,
      "en",
    );
    expect(verdicts[0].status).toBe("verified");
    expect(verdicts[1].reason).toBe("The content does not clearly match the text on page 3.");
    expect(verdicts[2].reason).toBe(
      "The content does not clearly match the text on pages 1, 2 and 3.",
    );
  });

  it("a page that does not exist gives no words to match", () => {
    const [verdict] = groundItems(
      [{ id: "p", text: "Normalisering", sourcePages: [99] }],
      PAGES,
      "nb",
    );
    expect(verdict).toEqual({
      id: "p",
      status: "unverified",
      reason: "Innholdet samsvarer ikke tydelig med teksten på side 99.",
    });
  });

  it("keeps the items' order and ids; empty input → empty output", () => {
    const items = ["x", "y", "z"].map((id) => ({ id, text: "Normalisering", sourcePages: [1] }));
    expect(groundItems(items, PAGES, "nb").map((v) => v.id)).toEqual(["x", "y", "z"]);
    expect(groundItems([], PAGES, "nb")).toEqual([]);
  });

  it("the reason never contains the item's or the page's text", () => {
    const [verdict] = groundItems(
      [{ id: "q", text: "Hemmelig innhold om sjiraffer", sourcePages: [1, 3] }],
      PAGES,
      "nb",
    );
    expect(verdict.reason).toBe("Innholdet samsvarer ikke tydelig med teksten på sidene 1 og 3.");
    expect(verdict.reason).not.toMatch(/sjiraff|Hemmelig|Normaliseringen/i);
  });
});

describe("normalisation and stemming", () => {
  it("lower-cases, splits on non letters/digits, keeps æøå and 3NF, drops short tokens and stopwords", () => {
    expect([...significantTokens("Primærnøkkel (PK) i 3NF-tabeller, og det er bra!", "nb")]).toEqual([
      "primærnøkkel",
      "3nf",
      "tabeller",
      "bra",
    ]);
    expect([...significantTokens("The key of the table is the row", "en")]).toEqual([
      "key",
      "table",
      "row",
    ]);
  });

  it("tokens match as prefixes or with a shared prefix of at least 5 characters", () => {
    expect(tokensMatch("normalisering", "normaliseringen")).toBe(true);
    expect(tokensMatch("tabell", "tabeller")).toBe(true);
    expect(tokensMatch("databasen", "databaser")).toBe(true); // "datab"
    expect(tokensMatch("data", "dato")).toBe(false); // 3 shared, not a prefix
    expect(tokensMatch("rader", "radio")).toBe(false); // 3 shared
  });

  it("the shared-prefix rule: exactly 5 shared characters match, 4 do not", () => {
    expect(tokensMatch("databasen", "databruk")).toBe(true); // "datab", then a ≠ r
    expect(tokensMatch("databruk", "databasen")).toBe(true);
    expect(tokensMatch("datamodell", "databasen")).toBe(false); // "data", then m ≠ b
  });

  it("the length floor (decision 5): a prefix match needs a shorter token of at least 5 characters", () => {
    // A 3-letter page word must not match every longer word starting with it.
    expect(tokensMatch("rad", "radio")).toBe(false);
    expect(tokensMatch("radio", "rad")).toBe(false);
    expect(tokensMatch("kan", "kanskje")).toBe(false);
    expect(tokensMatch("can", "candidate")).toBe(false);
    expect(tokensMatch("data", "databasen")).toBe(false); // 4 characters
    expect(tokensMatch("tabel", "tabeller")).toBe(true); // 5 characters
    // Equal tokens always match, however short.
    expect(tokensMatch("rad", "rad")).toBe(true);
    expect(tokensMatch("3nf", "3nf")).toBe(true);
  });

  it("an item whose words only start with short page words is not verified", () => {
    const [verdict] = groundItems(
      [{ id: "s", text: "Radioaktivitet kanskje", sourcePages: [1] }],
      [{ page_number: 1, text: "En rad kan ha mange felt." }],
      "nb",
    );
    expect(verdict.status).toBe("unverified");
  });

  it("NFKC and soft hyphens: ligatures, decomposed letters and U+00AD do not split or change words", () => {
    // U+FB01 "ﬁ" ligature, a + U+030A (combining ring), soft hyphen inside a word.
    expect([...significantTokens("Deﬁnisjon av såkalt normali­sering", "nb")]).toEqual([
      "definisjon",
      "såkalt",
      "normalisering",
    ]);
    const verdicts = groundItems(
      [
        { id: "t", text: "Definisjon av såkalt normalisering", sourcePages: [1] },
        { id: "u", text: "Deﬁnisjon av såkalt normali­sering", sourcePages: [2] },
      ],
      [
        { page_number: 1, text: "Deﬁnisjonen av såkalt normali­seringen." },
        { page_number: 2, text: "Definisjonen av såkalt normaliseringen." },
      ],
      "nb",
    );
    expect(verdicts.map((v) => v.status)).toEqual(["verified", "verified"]);
  });
});

describe("stopwords (review pass 1, V2/E3)", () => {
  for (const language of ["nb", "en"] as const) {
    it(`every ${language} stopword of 3+ characters yields no token`, () => {
      const words = [...GROUNDING_STOPWORDS[language]].filter((word) => word.length >= 3);
      expect(words.length).toBeGreaterThan(0);
      for (const word of words) {
        expect([...significantTokens(word, language)], word).toEqual([]);
        // Also capitalised and with punctuation, as in a question.
        expect([...significantTokens(`${word[0].toUpperCase()}${word.slice(1)}?`, language)], word).toEqual(
          [],
        );
      }
    });
  }

  it("includes the question words added in review pass 1", () => {
    for (const word of ["hvem", "definer", "oppgi", "angi"]) {
      expect(GROUNDING_STOPWORDS.nb.has(word), word).toBe(true);
    }
    for (const word of ["who", "whom", "whose", "does", "define", "list", "identify"]) {
      expect(GROUNDING_STOPWORDS.en.has(word), word).toBe(true);
    }
  });

  it("English: \"what\" decides the verdict (1 of 2 words matched, not 1 of 3)", () => {
    const [verdict] = groundItems(
      [{ id: "v", text: "What identifies a giraffe?", sourcePages: [3] }],
      [{ page_number: 3, text: "A primary key identifies each row." }],
      "en",
    );
    expect([...significantTokens("What identifies a giraffe?", "en")]).toEqual(["identifies", "giraffe"]);
    expect(verdict.status).toBe("verified");
  });

  it("Norwegian: \"hvem\" decides the verdict the same way", () => {
    const [verdict] = groundItems(
      [{ id: "w", text: "Hvem identifiserer sjiraffen?", sourcePages: [2] }],
      PAGES,
      "nb",
    );
    expect(verdict.status).toBe("verified");
  });
});

describe("language gate (decision 4)", () => {
  it("normalises detected_language: en → en; nb, no, nn and null → nb", () => {
    expect(groundingLanguageOf("en")).toBe("en");
    expect(groundingLanguageOf("nb")).toBe("nb");
    expect(groundingLanguageOf("no")).toBe("nb");
    expect(groundingLanguageOf("nn")).toBe("nb");
    expect(groundingLanguageOf(null)).toBe("nb");
    expect(groundingLanguageOf(undefined)).toBe("nb");
  });

  it("grounds only when the Output Language matches the Document's language", () => {
    expect(canGround("nb", "nb")).toBe(true);
    expect(canGround("nb", null)).toBe(true);
    expect(canGround("en", "en")).toBe(true);
    expect(canGround("en", "nb")).toBe(false);
    expect(canGround("en", null)).toBe(false);
    expect(canGround("nb", "en")).toBe(false);
  });

  it("an English item lexically checked against Norwegian pages would be flagged (why the gate exists)", () => {
    const [verdict] = groundItems(
      [{ id: "r", text: "A primary key uniquely identifies each row in the table.", sourcePages: [2] }],
      PAGES,
      "en",
    );
    expect(verdict.status).toBe("unverified");
  });
});

describe("unverifiedReason", () => {
  it("one page, two pages, several pages, duplicates (nb and en)", () => {
    expect(unverifiedReason([12], "nb")).toBe("Innholdet samsvarer ikke tydelig med teksten på side 12.");
    expect(unverifiedReason([12, 14], "nb")).toBe(
      "Innholdet samsvarer ikke tydelig med teksten på sidene 12 og 14.",
    );
    expect(unverifiedReason([12, 12], "nb")).toBe(
      "Innholdet samsvarer ikke tydelig med teksten på side 12.",
    );
    expect(unverifiedReason([12], "en")).toBe("The content does not clearly match the text on page 12.");
    expect(unverifiedReason([12, 14], "en")).toBe(
      "The content does not clearly match the text on pages 12 and 14.",
    );
  });

  it("three or more pages (nb)", () => {
    expect(unverifiedReason([1, 2, 3], "nb")).toBe(
      "Innholdet samsvarer ikke tydelig med teksten på sidene 1, 2 og 3.",
    );
    expect(unverifiedReason([4, 7, 9, 12], "nb")).toBe(
      "Innholdet samsvarer ikke tydelig med teksten på sidene 4, 7, 9 og 12.",
    );
  });
});
