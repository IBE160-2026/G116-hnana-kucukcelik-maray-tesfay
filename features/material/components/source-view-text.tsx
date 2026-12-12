import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";

// The text of one page from document_pages (Story 2.6, AD-5, Decision 5):
// for a text Document always, for a PDF in "Vis som tekst" mode. Shown in a
// ScrollArea with the Document's detected language as `lang` ("" when it
// is unknown, never an inherited nb); an empty page
// says so instead of showing an empty box. The text region is focusable, so
// the arrow keys scroll it (they change pages only in the header).

export const EMPTY_PAGE_TEXT = "Denne siden har ingen tekst.";

export function SourceViewText({
  text,
  lang,
  labelledBy,
}: {
  text: string;
  /** The Document's language; "" marks it as unknown. */
  lang?: string;
  /** The id of the "Side N av M" heading, which names the region. */
  labelledBy?: string;
}) {
  const empty = text.trim() === "";
  return (
    <ScrollArea className="h-full">
      <div
        tabIndex={0}
        role="region"
        aria-labelledby={labelledBy}
        className="p-4 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {empty ? (
          <p lang="nb" className="text-muted-foreground">
            {EMPTY_PAGE_TEXT}
          </p>
        ) : (
          <div lang={lang} className="whitespace-pre-wrap break-words">
            {text}
          </div>
        )}
      </div>
    </ScrollArea>
  );
}

/** The loading state: a Skeleton the size of a page (A4 portrait). */
export function PageSkeleton() {
  return (
    <div aria-busy="true" data-testid="source-page-skeleton" className="w-full p-4">
      <Skeleton className="aspect-[210/297] w-full" />
    </div>
  );
}
