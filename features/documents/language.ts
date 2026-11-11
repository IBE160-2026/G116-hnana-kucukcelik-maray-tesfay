// Detects a Document's language (FR7) from its stored text with a stopword
// count: the Output Language default and the `lang` of source text. Pure, no
// dependency. Bokmål and Nynorsk both count as "nb"; anything unclear (a tie,
// too few stopwords, another language) falls back to "nb".

import type { DocumentLanguage } from "./document-input";

// Frequent function words, without words that are common in both languages
// or in German (e.g. "i", "at", "for", "in", "so", "was", "men").
const NB_WORDS = new Set([
  // Bokmål
  "og", "det", "er", "som", "en", "et", "på", "til", "av", "med", "ikke",
  "den", "de", "har", "jeg", "vi", "kan", "skal", "om", "fra", "eller",
  "også", "ved", "seg", "så", "hva", "hvor", "når", "dette", "disse",
  "blir", "ble", "være", "etter", "mellom", "sin", "sine", "hun", "han",
  "kunne", "mot", "bare", "hvordan", "hvis", "noe", "mye", "må", "vil",
  "denne", "dem", "oss", "får", "nå", "slik", "hvilke",
  // Nynorsk
  "ikkje", "eg", "dei", "kva", "korleis", "frå", "vere", "berre", "mykje",
  "noko", "desse", "eit", "ein", "kvar", "korfor",
  "fordi", "òg", "vart", "blei", "hjå", "sjølv", "nokre", "deira", "vore",
]);

const EN_WORDS = new Set([
  "the", "and", "of", "to", "is", "that", "it", "with", "as", "are", "this",
  "be", "by", "from", "or", "have", "not", "which", "you", "they", "their",
  "has", "been", "were", "would", "there", "what", "when", "these", "those",
  "its", "but", "if", "more", "than", "into", "about", "between", "how",
  "can", "should", "each", "other", "such", "we", "our", "on",
]);

// Fewer English hits than this is too little text to leave the default.
const MIN_EN_HITS = 3;
// Enough words to decide; keeps long Documents cheap.
const MAX_WORDS = 20_000;

/** "en" only when English stopwords clearly win; otherwise "nb". */
export function detectLanguage(texts: readonly string[]): DocumentLanguage {
  let nb = 0;
  let en = 0;
  let words = 0;
  for (const text of texts) {
    for (const match of text.toLowerCase().matchAll(/\p{L}+/gu)) {
      const word = match[0];
      if (NB_WORDS.has(word)) nb++;
      if (EN_WORDS.has(word)) en++;
      if (++words >= MAX_WORDS) break;
    }
    if (words >= MAX_WORDS) break;
  }
  return en >= MIN_EN_HITS && en > nb ? "en" : "nb";
}
