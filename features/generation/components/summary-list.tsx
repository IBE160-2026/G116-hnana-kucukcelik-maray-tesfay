import type { SummarySectionView } from "../queries";

// The Document's summaries, grouped by Section, each point with its source
// pages ("s. N"). Text is in the Output Language of the job that wrote it,
// so each Section gets that `lang`.

export function formatPages(pages: readonly number[]): string {
  return `s. ${pages.join(", ")}`;
}

export function formatRange(first: number, last: number): string {
  return first === last ? `s. ${first}` : `s. ${first}–${last}`;
}

export function SummaryList({ sections }: { sections: SummarySectionView[] }) {
  if (sections.length === 0) return null;
  return (
    <section aria-labelledby="summaries-heading" className="flex flex-col gap-6">
      <h2 id="summaries-heading" className="text-xl font-semibold">
        Sammendrag
      </h2>
      {sections.map((section) => (
        <article key={section.index} lang={section.lang} className="flex flex-col gap-2">
          <h3 className="font-medium">
            {section.title}{" "}
            <span className="text-sm font-normal text-muted-foreground">
              ({formatRange(section.firstPage, section.lastPage)})
            </span>
          </h3>
          <ul className="flex list-disc flex-col gap-1 pl-5">
            {section.points.map((point) => (
              <li key={point.id}>
                {point.text}{" "}
                <span className="text-sm text-muted-foreground" lang="nb">
                  ({formatPages(point.sourcePages)})
                </span>
              </li>
            ))}
          </ul>
        </article>
      ))}
    </section>
  );
}
