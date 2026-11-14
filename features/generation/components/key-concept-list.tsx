import type { KeyConceptView } from "../queries";
import { formatPages } from "./summary-list";

// The Document's Key Concepts (on /documents/[id]/nokkelbegreper), in
// stored order (first appearance in the Document), each with its source
// pages. Term and definition carry the `lang` of the job that wrote them;
// the page references are UI text (nb).

export const EMPTY_KEY_CONCEPTS = "Ingen nøkkelbegreper ennå.";

export function KeyConceptList({ concepts }: { concepts: KeyConceptView[] }) {
  if (concepts.length === 0) {
    return <p className="text-muted-foreground">{EMPTY_KEY_CONCEPTS}</p>;
  }
  return (
    <dl className="flex flex-col gap-4">
      {concepts.map((concept) => (
        <div key={concept.id} className="flex flex-col gap-1">
          <dt className="font-medium" lang={concept.lang}>
            {concept.term}
          </dt>
          <dd>
            <span lang={concept.lang}>{concept.definition}</span>{" "}
            <span className="text-sm text-muted-foreground" lang="nb">
              ({formatPages(concept.sourcePages)})
            </span>
          </dd>
        </div>
      ))}
    </dl>
  );
}
