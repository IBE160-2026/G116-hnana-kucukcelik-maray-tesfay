// The E2E fixture of Story 3.4 (Standardvalg "E2E-fixture og faste svar"):
// the PDF's page texts and the four fixed answers of the fake Anthropic
// server, in ONE place. Used by:
// - tests/e2e/fake-anthropic-server.mjs, which imports this file directly
//   (plain `node`, no loader: Node 24 strips the types of a .ts file
//   itself), so this file must stay erasable TypeScript only — no imports,
//   no enums, no namespaces, no parameter properties, no path aliases;
// - tests/e2e/core-loop.spec.ts (the page texts and the file name);
// - tests/unit/e2e-fixture.test.ts, which runs the four answers through
//   the real validators in lib/ai with pageCount 3 and Detail Level
//   "standard", so the E2E run can never fail on validation.
// Every value is ASCII (makeTextPdf writes ASCII only).

export const E2E_FILE_NAME = "e2e-databaser.pdf";

/** One line per page; each well over MIN_PAGE_TEXT_CHARS (20) and recognised as nb. */
export const E2E_PAGE_TEXTS = [
  "En primaernokkel identifiserer hver rad i en tabell entydig og kan aldri vaere tom.",
  "En fremmednokkel peker til primaernokkelen i en annen tabell og sikrer referanseintegritet.",
  "Normalisering reduserer redundans, og en indeks gjor oppslag raskere i databasen.",
] as const;

export const E2E_PAGE_COUNT = 3;

/** summaries: one Section over pages 1-3, three points (pointsRange("standard") = 3-9). */
export const SUMMARIES_ANSWER = {
  sections: [
    {
      title: "Databaser",
      first_page: 1,
      last_page: 3,
      points: [
        {
          text: "En primaernokkel identifiserer hver rad i en tabell entydig og kan aldri vaere tom.",
          source_pages: [1],
        },
        {
          text: "En fremmednokkel peker til primaernokkelen i en annen tabell og sikrer referanseintegritet.",
          source_pages: [2],
        },
        {
          text: "Normalisering reduserer redundans, og en indeks gjor oppslag raskere i databasen.",
          source_pages: [3],
        },
      ],
    },
  ],
};

/** key_concepts: three concepts, one sentence each (1-60, at most two sentences). */
export const KEY_CONCEPTS_ANSWER = {
  concepts: [
    {
      term: "Primaernokkel",
      definition: "En primaernokkel identifiserer hver rad i en tabell entydig.",
      source_pages: [1],
    },
    {
      term: "Fremmednokkel",
      definition: "En fremmednokkel peker til primaernokkelen i en annen tabell.",
      source_pages: [2],
    },
    {
      term: "Normalisering",
      definition: "Normalisering reduserer redundans i databasen.",
      source_pages: [3],
    },
  ],
};

/** flashcards: five cards (flashcardRange(3) = 5-10). */
export const FLASHCARDS_ANSWER = {
  cards: [
    { front: "Hva identifiserer en primaernokkel?", back: "Hver rad i en tabell, entydig.", source_pages: [1] },
    { front: "Hva peker en fremmednokkel til?", back: "Primaernokkelen i en annen tabell.", source_pages: [2] },
    { front: "Hva reduserer normalisering?", back: "Redundans.", source_pages: [3] },
    { front: "Hva gjor en indeks?", back: "Den gjor oppslag raskere i databasen.", source_pages: [3] },
    { front: "Kan en primaernokkel vaere tom?", back: "Nei, den kan aldri vaere tom.", source_pages: [1] },
  ],
};

/** The multiple-choice Question at position 0: answered wrong (1), then right (0). */
export const E2E_FIRST_QUESTION = "Hva identifiserer en primaernokkel?";
export const E2E_FIRST_OPTIONS = [
  "Hver rad i en tabell entydig",
  "En rad i en annen tabell",
  "Rekkefolgen paa radene",
  "Antall kolonner i tabellen",
] as const;
export const E2E_WRONG_OPTION = 1;
export const E2E_CORRECT_OPTION = 0;

/**
 * quiz: five Questions (questionRange(3) = 5-10), four multiple choice and
 * one short answer (80 %, within 55-85 %; the short answer is required),
 * unique texts, four unique options each.
 */
export const QUIZ_ANSWER = {
  questions: [
    {
      type: "multiple_choice",
      question: E2E_FIRST_QUESTION,
      options: [...E2E_FIRST_OPTIONS],
      correct_option: E2E_CORRECT_OPTION,
      explanation: "En primaernokkel identifiserer hver rad i en tabell entydig og kan aldri vaere tom.",
      source_pages: [1],
    },
    {
      type: "multiple_choice",
      question: "Hva gjor en fremmednokkel?",
      options: [
        "Peker til primaernokkelen i en annen tabell",
        "Sletter rader automatisk",
        "Sorterer tabellen alfabetisk",
        "Lagrer bilder i databasen",
      ],
      correct_option: 0,
      explanation: "En fremmednokkel peker til primaernokkelen i en annen tabell og sikrer referanseintegritet.",
      source_pages: [2],
    },
    {
      type: "multiple_choice",
      question: "Hva reduserer normalisering?",
      options: ["Redundans", "Antall brukere", "Antall kolonner", "Hastigheten paa oppslag"],
      correct_option: 0,
      explanation: "Normalisering reduserer redundans.",
      source_pages: [3],
    },
    {
      type: "multiple_choice",
      question: "Hva gjor en indeks?",
      options: [
        "Gjor oppslag raskere i databasen",
        "Krypterer databasen",
        "Sletter duplikater",
        "Lager sikkerhetskopier",
      ],
      correct_option: 0,
      explanation: "En indeks gjor oppslag raskere i databasen.",
      source_pages: [3],
    },
    {
      type: "short_answer",
      question: "Forklar hva en primaernokkel er.",
      model_answer: "En kolonne som identifiserer hver rad entydig og aldri er tom.",
      source_pages: [1],
    },
  ],
};

/** The fixed answer per call kind, by the top-level key of the output schema. */
export const FIXED_ANSWERS = {
  sections: { kind: "summaries", answer: SUMMARIES_ANSWER },
  concepts: { kind: "key_concepts", answer: KEY_CONCEPTS_ANSWER },
  cards: { kind: "flashcards", answer: FLASHCARDS_ANSWER },
  questions: { kind: "quiz", answer: QUIZ_ANSWER },
} as const;

/** The four generation call kinds the fake server answers (and counts). */
export const GENERATION_KINDS = ["summaries", "key_concepts", "flashcards", "quiz"] as const;
