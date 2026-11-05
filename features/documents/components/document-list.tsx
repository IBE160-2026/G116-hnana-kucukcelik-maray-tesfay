import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import Link from "next/link";
import {
  formatPageCount,
  type DocumentStatus,
  type DocumentSummary,
} from "../document-input";

// The Course's Documents as cards (FR7, UX-DR10): file name, page count and
// a status Badge. Story 1.6 adds "Slett".

const STATUS_BADGE: Record<
  DocumentStatus,
  { label: string; variant: NonNullable<BadgeProps["variant"]> }
> = {
  extracting: { label: "Leser filen …", variant: "secondary" },
  ready: { label: "Klar", variant: "outline" },
  unsupported_scanned: { label: "Kan ikke leses", variant: "destructive" },
  extraction_failed: { label: "Noe gikk galt", variant: "destructive" },
};

export function DocumentList({
  courseId,
  documents,
}: {
  courseId: string;
  documents: DocumentSummary[];
}) {
  if (documents.length === 0) {
    return <p className="text-muted-foreground">Ingen dokumenter ennå.</p>;
  }

  return (
    <ul className="flex flex-col gap-3" aria-label="Dokumenter">
      {documents.map((document) => {
        const badge = STATUS_BADGE[document.status] ?? STATUS_BADGE.extracting;
        return (
          <li key={document.id}>
            <Card className="flex flex-col gap-3 p-4 shadow-none">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="break-words font-medium">
                    {document.file_name}
                  </h2>
                  {document.page_count != null && (
                    <p className="text-sm text-muted-foreground">
                      {formatPageCount(document.page_count)}
                    </p>
                  )}
                </div>
                <Badge variant={badge.variant}>{badge.label}</Badge>
              </div>
              {document.status === "unsupported_scanned" && (
                <p className="text-sm">
                  Denne PDF-en er skannet, så vi kan ikke lese teksten. Prøv en
                  PDF med tekst.
                </p>
              )}
              {document.status === "extraction_failed" && (
                <>
                  <p className="text-sm">Noe gikk galt da vi leste filen.</p>
                  <Button asChild variant="outline" size="sm" className="self-start">
                    <Link href={`/courses/${courseId}/upload`}>
                      Last opp på nytt
                    </Link>
                  </Button>
                </>
              )}
            </Card>
          </li>
        );
      })}
    </ul>
  );
}
