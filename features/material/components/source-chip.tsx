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
// åpne side 12"). These lists never mix Documents, so no Document name. UI
// text, so lang="nb".

export function SourceChip({
  sourcePages,
  onOpen,
  className,
}: {
  sourcePages: readonly number[];
  /** Called with the page and the clicked button (focus returns to it). */
  onOpen: (page: number, trigger: HTMLElement) => void;
  className?: string;
}) {
  const pages = chipPages(sourcePages);
  if (pages.length === 0) return null;
  return (
    <div lang="nb" className={cn("flex flex-wrap items-center gap-x-1 text-sm", className)}>
      <span className="text-muted-foreground">Kilde:</span>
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
  item,
  className,
}: {
  sourcePages: readonly number[];
  item?: ReactNode;
  className?: string;
}) {
  const view = useSourceView();
  if (!view) {
    const pages = chipPages(sourcePages);
    if (pages.length === 0) return null;
    return (
      <p lang="nb" className={cn("text-sm text-muted-foreground", className)}>
        Kilde: s. {pages.join(", ")}
      </p>
    );
  }
  return (
    <SourceChip
      sourcePages={sourcePages}
      className={className}
      onOpen={(page, trigger) => view.open(page, { item, trigger })}
    />
  );
}
