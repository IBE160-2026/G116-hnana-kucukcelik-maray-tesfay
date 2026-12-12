// Grounding (FR19, AD-8, Story 2.5): checks generated items against the
// Document's own page text. Not a Claude call: a pure, deterministic,
// synchronous word-overlap comparison with no database access and no
// network call, so Q&A Answers (AD-12) can reuse it unchanged.
//
// Each item's text and the text of its cited pages are normalised (NFKC,
// soft hyphens removed, lower-case, everything but Unicode letters and
// digits becomes a space, tokens under 3 characters and stopwords dropped).
// Equal tokens match; otherwise, only when the shorter token has at least 5
// characters, they match when one is a prefix of the other or they share a
// prefix of at least 5 characters (decision 5). An item is verified when at least half of its
// significant tokens match a token on its cited pages, or when it has no
// significant tokens at all. The threshold was calibrated against real
// material on dev (spec 2.5, Implementation Notes).

export type GroundingLanguage = "nb" | "en";

export type GroundingItem = { id: string; text: string; sourcePages: number[] };
export type GroundingPage = { page_number: number; text: string };
export type GroundingVerdict = {
  id: string;
  status: "verified" | "unverified";
  reason: string | null;
};

/** The share of an item's significant words that must match its pages. */
export const GROUNDING_THRESHOLD = 0.5;
/** Tokens shorter than this are not significant. */
const MIN_TOKEN_LENGTH = 3;
/**
 * Two tokens sharing a prefix this long count as the same word; also the
 * minimum length of the shorter token for any prefix match (decision 5).
 */
const MIN_SHARED_PREFIX = 5;

const STOPWORDS: Record<GroundingLanguage, ReadonlySet<string>> = {
  nb: new Set([
    "og", "i", "det", "som", "en", "et", "på", "til", "er", "av", "for", "med",
    "de", "ikke", "den", "at", "om", "har", "var", "jeg", "du", "vi",
    // Question words: they never appear in the source text.
    "hva", "hvilken", "hvilket", "hvilke", "hvorfor", "hvordan", "hvor", "når",
    "forklar", "beskriv", "nevn", "gjør", "kalles", "betyr",
    "hvem", "definer", "oppgi", "angi",
  ]),
  en: new Set([
    "the", "a", "an", "of", "to", "and", "is", "on", "with", "that", "this",
    "for", "are", "was", "be", "as",
    "what", "which", "why", "how", "when", "where", "explain", "describe", "name",
    "who", "whom", "whose", "does", "define", "list", "identify",
  ]),
};

/** The stopword lists per language (read-only; exported for tests). */
export const GROUNDING_STOPWORDS: Readonly<Record<GroundingLanguage, ReadonlySet<string>>> =
  STOPWORDS;

/** The significant tokens of a text, deduplicated. */
export function significantTokens(text: string, language: GroundingLanguage): Set<string> {
  const stopwords = STOPWORDS[language];
  const tokens = new Set<string>();
  // NFKC folds PDF ligatures (U+FB01 "fi" → "fi") and composes decomposed
  // letters (a + U+030A → å); a soft hyphen (U+00AD) would split a word.
  const normalised = text
    .normalize("NFKC")
    .replace(/­/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ");
  for (const token of normalised.split(" ")) {
    if (token.length < MIN_TOKEN_LENGTH || stopwords.has(token)) continue;
    tokens.add(token);
  }
  return tokens;
}

/**
 * Prefix stemming (decision 5): equal tokens match; a prefix or shared-prefix
 * match counts only when the shorter token has at least 5 characters, so a
 * short word ("rad", "can") does not match every longer word it starts.
 */
export function tokensMatch(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < MIN_SHARED_PREFIX) return false;
  if (a.startsWith(b) || b.startsWith(a)) return true;
  return a.slice(0, MIN_SHARED_PREFIX) === b.slice(0, MIN_SHARED_PREFIX);
}

function matchesAny(token: string, pageTokens: ReadonlySet<string>): boolean {
  if (pageTokens.has(token)) return true;
  for (const candidate of pageTokens) {
    if (tokensMatch(token, candidate)) return true;
  }
  return false;
}

/** "12", "12 og 14", "1, 2 og 3" (nb) / "12 and 14" (en). */
function joinPages(pages: readonly number[], and: string): string {
  if (pages.length <= 1) return pages.join("");
  return `${pages.slice(0, -1).join(", ")} ${and} ${pages.at(-1)}`;
}

/**
 * The reason for an unverified item, in the job's Output Language. Only
 * page numbers, never the item's or the source's text.
 */
export function unverifiedReason(sourcePages: readonly number[], language: GroundingLanguage): string {
  const pages = [...new Set(sourcePages)];
  if (language === "en") {
    if (pages.length === 0) return "The content does not clearly match the text in the document.";
    const where = pages.length === 1 ? `page ${pages[0]}` : `pages ${joinPages(pages, "and")}`;
    return `The content does not clearly match the text on ${where}.`;
  }
  if (pages.length === 0) return "Innholdet samsvarer ikke tydelig med teksten i dokumentet.";
  const where = pages.length === 1 ? `side ${pages[0]}` : `sidene ${joinPages(pages, "og")}`;
  return `Innholdet samsvarer ikke tydelig med teksten på ${where}.`;
}

/**
 * The language a Document's detected_language counts as for the grounding
 * language gate (decision 4): any Norwegian variant and null count as nb.
 */
export function groundingLanguageOf(detected: string | null | undefined): GroundingLanguage {
  return detected?.trim().toLowerCase() === "en" ? "en" : "nb";
}

/**
 * The language gate (decision 4): grounding runs only when the job's Output
 * Language matches the Document's detected language.
 */
export function canGround(outputLanguage: string, detectedLanguage: string | null | undefined): boolean {
  return groundingLanguageOf(outputLanguage) === groundingLanguageOf(detectedLanguage);
}

/**
 * The verdict for each item against the text of its own source pages.
 * `language` (the job's Output Language) selects the stopwords and the
 * reason text only.
 */
export function groundItems(
  items: readonly GroundingItem[],
  pages: readonly GroundingPage[],
  language: GroundingLanguage,
): GroundingVerdict[] {
  const pageText = new Map<number, string>();
  for (const page of pages) pageText.set(page.page_number, page.text);
  const pageTokens = new Map<number, Set<string>>();
  const tokensOfPage = (pageNumber: number): Set<string> => {
    let tokens = pageTokens.get(pageNumber);
    if (!tokens) {
      tokens = significantTokens(pageText.get(pageNumber) ?? "", language);
      pageTokens.set(pageNumber, tokens);
    }
    return tokens;
  };

  return items.map((item) => {
    const itemTokens = significantTokens(item.text, language);
    if (itemTokens.size === 0) return { id: item.id, status: "verified", reason: null };
    const cited = new Set<string>();
    for (const pageNumber of new Set(item.sourcePages)) {
      for (const token of tokensOfPage(pageNumber)) cited.add(token);
    }
    let matched = 0;
    for (const token of itemTokens) {
      if (matchesAny(token, cited)) matched += 1;
    }
    return matched / itemTokens.size >= GROUNDING_THRESHOLD
      ? { id: item.id, status: "verified", reason: null }
      : { id: item.id, status: "unverified", reason: unverifiedReason(item.sourcePages, language) };
  });
}
