"use client";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { FileText } from "lucide-react";
import type { ReactNode } from "react";
import { chipPages, sourceChipText } from "../source-document";
import { useSourceView } from "../source-view-context";

// The source chip (Story 2.6, UX-DR5, DESIGN.md): the label "Kilde:" and one
// small link button per referenced page ("s. 12"), each opening the source
// view at its own page. The label stands in front of the buttons, not inside
// them; each button's accessible name starts with its visible text ("s. 12,
// åpne side 12"). A list that mixes Documents (the Course page's Weak
// Points, Story 3.4) passes `documentName`, and the label becomes
// "Kilde: <dokumentnavn>," in front of the pages (DESIGN.md: "Kilde: Uke 5 –
// Datamodellering, s. 12"); the material lists never mix Documents and
// leave it out, so their chip is unchanged. UI text, so lang="nb".
// Story 5.5 (decision 2): the label carrying the name has min-w-0 and
// break-words (and the row min-w-0), so a long, unbroken file name wraps
// instead of running past a 360 px screen.

/** The label in front of the page buttons. */
function chipLabel(documentName?: string): string {
  return documentName ? `Kilde: ${documentName},` : "Kilde:";
}

export function SourceChip({
  sourcePages,
  documentName,
  onOpen,
  className,
}: {
  sourcePages: readonly number[];
  /** Shown before the pages when the list mixes Documents (Story 3.4). */
  documentName?: string;
  /** Called with the page and the clicked button (focus returns to it). */
  onOpen: (page: number, trigger: HTMLElement) => void;
  className?: string;
}) {
  const pages = chipPages(sourcePages);
  if (pages.length === 0) return null;
  return (
    <div lang="nb" className={cn("flex min-w-0 flex-wrap items-center gap-x-1 text-sm", className)}>
      <span className="min-w-0 break-words text-muted-foreground">{chipLabel(documentName)}</span>
      {pages.map((page) => {
        const { visible, label } = sourceChipText(page);
        return (
          <Button
            key={page}
            type="button"
            variant="link"
            size="sm"
            className="h-auto gap-1 px-1 py-0.5 text-sm"
            aria-label={label}
            onClick={(event) => onOpen(page, event.currentTarget)}
          >
            <FileText aria-hidden="true" />
            {visible}
          </Button>
        );
      })}
    </div>
  );
}

/**
 * A material item's chip, wired to the page's SourceView. `item` is the
 * item as it should be pinned next to the page; the pinned copy's own chip
 * omits it (the view keeps its item). Outside a SourceViewProvider it shows
 * the pages as plain text.
 */
export function ItemSourceChip({
  sourcePages,
  documentName,
  item,
  className,
}: {
  sourcePages: readonly number[];
  /** Passed on to SourceChip (also in the plain-text form). */
  documentName?: string;
  item?: ReactNode;
  className?: string;
}) {
  const view = useSourceView();
  if (!view) {
    const pages = chipPages(sourcePages);
    if (pages.length === 0) return null;
    return (
      <p lang="nb" className={cn("min-w-0 break-words text-sm text-muted-foreground", className)}>
        {chipLabel(documentName)} s. {pages.join(", ")}
      </p>
    );
  }
  return (
    <SourceChip
      sourcePages={sourcePages}
      documentName={documentName}
      className={className}
      onOpen={(page, trigger) => view.open(page, { item, trigger })}
    />
  );
}
