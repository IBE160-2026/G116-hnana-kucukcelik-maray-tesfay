import { UnverifiedReason, VerificationBadge, itemCardClass } from "@/features/material";
import type { SummarySectionView } from "../queries";

// The Document's summaries (on /documents/[id]/sammendrag), grouped by
// Section, each point with its source pages ("s. N"). Text is in the
// Output Language of the job that wrote it, so each Section gets that
// `lang`; the page references are UI text (nb). Story 2.5: each point sits
// in a small bordered card with its verification badge top-right and, when
// unverified, the reason under the text and the amber left border. The
// badges show the state at page load (no live refresh here, decision 3).

export const EMPTY_SUMMARIES = "Ingen sammendrag ennå.";

/** "s. 12" / "s. 12, 14". */
export function formatPages(pages: readonly number[]): string {
  return `s. ${pages.join(", ")}`;
}

export function formatRange(first: number, last: number): string {
  return first === last ? `s. ${first}` : `s. ${first}–${last}`;
}

export function SummaryList({ sections }: { sections: SummarySectionView[] }) {
  if (sections.length === 0) {
    return <p className="text-muted-foreground">{EMPTY_SUMMARIES}</p>;
  }
  return (
    <div className="flex flex-col gap-6">
      {sections.map((section) => (
        <article key={section.index} lang={section.lang} className="flex flex-col gap-2">
          <h2 className="font-medium">
            {section.title}{" "}
            <span className="text-sm font-normal text-muted-foreground" lang="nb">
              ({formatRange(section.firstPage, section.lastPage)})
            </span>
          </h2>
          <ul className="flex flex-col gap-2">
            {section.points.map((point) => {
              const unverified = point.verificationStatus === "unverified";
              return (
                <li key={point.id} className={itemCardClass(unverified, "flex flex-col gap-2 p-3")}>
                  <div className="flex items-start justify-between gap-3">
                    <p>
                      {point.text}{" "}
                      <span className="text-sm text-muted-foreground" lang="nb">
                        ({formatPages(point.sourcePages)})
                      </span>
                    </p>
                    <VerificationBadge
                      status={point.verificationStatus}
                      jobEnded={point.jobEnded}
                      editedByUser={point.editedByUser}
                    />
                  </div>
                  {unverified && point.unverifiedReason && (
                    <UnverifiedReason reason={point.unverifiedReason} lang={section.lang} />
                  )}
                </li>
              );
            })}
          </ul>
        </article>
      ))}
    </div>
  );
}
