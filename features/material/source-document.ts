import { fileKind } from "@/features/documents/limits";

// What the source view needs to know about the Document it shows (Story
// 2.6). Pure: no Supabase or Next.js imports, so the server pages, the
// client components and the tests can all use it.

export type SourceDocument = {
  id: string;
  fileName: string;
  /** Total pages (PDF pages or .txt/.md segments) of the Document. */
  pageCount: number | null;
  /** documents.detected_language, the `lang` of text shown from document_pages. */
  detectedLanguage: string | null;
};

/** The fields of a Document row (getDocument) that the source view uses. */
export function sourceDocumentOf(document: {
  id: string;
  file_name: string;
  page_count: number | null;
  detected_language: string | null;
}): SourceDocument {
  return {
    id: document.id,
    fileName: document.file_name,
    pageCount: document.page_count,
    detectedLanguage: document.detected_language,
  };
}

/**
 * "pdf" renders the stored file with react-pdf; "text" always shows the
 * document_pages text (Decision 5). A name without a supported extension
 * cannot happen (registerDocument refuses it); it is shown as text, which
 * never touches the file.
 */
export function sourceKindOf(document: Pick<SourceDocument, "fileName">): "pdf" | "text" {
  return fileKind(document.fileName) === "pdf" ? "pdf" : "text";
}

/** The page count for "Side N av M" and the page buttons (at least N). */
export function totalPagesOf(document: Pick<SourceDocument, "pageCount">, page: number): number {
  return Math.max(document.pageCount ?? 0, page, 1);
}

/** A chip's pages: each page once, in ascending order. */
export function chipPages(pages: readonly number[]): number[] {
  return [...new Set(pages)].sort((a, b) => a - b);
}

/** The visible text and the accessible name of a source-chip button. */
export function sourceChipText(page: number): { visible: string; label: string } {
  return { visible: `s. ${page}`, label: `s. ${page}, åpne side ${page}` };
}

/** "Side 12 av 40". */
export function pageHeading(page: number, total: number): string {
  return `Side ${page} av ${total}`;
}

/** The address "Åpne i ny fane" opens: the signed URL at the page. */
export function newTabUrl(signedUrl: string, page: number): string {
  return `${signedUrl}#page=${page}`;
}
