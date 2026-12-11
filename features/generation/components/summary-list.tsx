import {
  DeleteItemButton,
  EditSummaryPointButton,
  EditedByYou,
  ItemFooter,
  ItemSourceChip,
  UnverifiedReason,
  VerificationBadge,
  itemCardClass,
} from "@/features/material";
import type { ReactNode } from "react";
import type { ContentLanguage, SummaryPointView, SummarySectionView } from "../queries";

// The Document's summaries (on /documents/[id]/sammendrag), grouped by
// Section, each point with its source pages ("s. N"). Text is in the
// Output Language of the job that wrote it, so each Section gets that
// `lang`; the page references are UI text (nb). Story 2.5: each point sits
// in a small bordered card with its verification badge top-right and, when
// unverified, the reason under the text and the amber left border. The
// badges show the state at page load (no live refresh here, decision 3).
// Story 2.6: the source pages are a SourceChip at the bottom of the card,
// which opens the source view with this card pinned next to the page
// (Decision 7); the pinned copy's own chip only switches the page.
// Story 4.1 + 4.2: "Rediger" and "Slett" next to the chip of each card (not
// on the pinned copy), and "Redigert av deg" under the badge of an edited
// point.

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
              const cardClass = itemCardClass(
                point.verificationStatus === "unverified",
                "flex flex-col gap-2 p-4",
              );
              const pinned = (
                <div lang={section.lang} className={cardClass}>
                  <SummaryPointContent
                    point={point}
                    lang={section.lang}
                    chip={<ItemSourceChip sourcePages={point.sourcePages} />}
                  />
                </div>
              );
              return (
                <li key={point.id} className={cardClass}>
                  <SummaryPointContent
                    point={point}
                    lang={section.lang}
                    chip={<ItemSourceChip sourcePages={point.sourcePages} item={pinned} />}
                    actions={
                      <>
                        <EditSummaryPointButton id={point.id} text={point.text} lang={section.lang} />
                        <DeleteItemButton kind="summary_point" id={point.id} />
                      </>
                    }
                  />
                </li>
              );
            })}
          </ul>
        </article>
      ))}
    </div>
  );
}

export type ExamplePoint = { point: SummaryPointView; lang: ContentLanguage };

/**
 * Minimal+ (2026-12-11): up to two example points for the Document page,
 * the first unverified point (if any) before the first verified one, so the
 * badge, the reason and the source chip are shown where the student starts.
 * Points that are neither (not checked, still checking) are not picked.
 */
export function pickExamplePoints(sections: readonly SummarySectionView[]): ExamplePoint[] {
  const all = sections.flatMap((section) =>
    section.points.map((point) => ({ point, lang: section.lang })),
  );
  return (["unverified", "verified"] as const)
    .map((status) => all.find((entry) => entry.point.verificationStatus === status))
    .filter((entry): entry is ExamplePoint => entry !== undefined);
}

/**
 * One summary point as a card outside the summary page (Minimal+: the
 * Document page's examples): the same content as in SummaryList, with the
 * source chip wired to the page's SourceView, but no "Rediger" / "Slett".
 */
export function SummaryPointPreview({ point, lang }: ExamplePoint) {
  const cardClass = itemCardClass(
    point.verificationStatus === "unverified",
    "flex flex-col gap-2 p-4",
  );
  const pinned = (
    <div lang={lang} className={cardClass}>
      <SummaryPointContent
        point={point}
        lang={lang}
        chip={<ItemSourceChip sourcePages={point.sourcePages} />}
      />
    </div>
  );
  return (
    <li lang={lang} className={cardClass}>
      <SummaryPointContent
        point={point}
        lang={lang}
        chip={<ItemSourceChip sourcePages={point.sourcePages} item={pinned} />}
      />
    </li>
  );
}

/** One point's card content: text, badge, reason, source chip and actions. */
function SummaryPointContent({
  point,
  lang,
  chip,
  actions,
}: {
  point: SummaryPointView;
  lang: ContentLanguage;
  chip: ReactNode;
  /** "Rediger" and "Slett"; left out on the pinned copy. */
  actions?: ReactNode;
}) {
  const unverified = point.verificationStatus === "unverified";
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 break-words">{point.text}</p>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <VerificationBadge
            status={point.verificationStatus}
            jobEnded={point.jobEnded}
            editedByUser={point.editedByUser}
          />
          <EditedByYou status={point.verificationStatus} jobEnded={point.jobEnded} editedByUser={point.editedByUser} />
        </div>
      </div>
      {unverified && point.unverifiedReason && (
        <UnverifiedReason reason={point.unverifiedReason} lang={lang} />
      )}
      <ItemFooter chip={chip} actions={actions} />
    </>
  );
}
