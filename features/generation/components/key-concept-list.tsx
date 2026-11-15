import { UnverifiedReason, VerificationBadge, itemCardClass } from "@/features/material";
import type { KeyConceptView } from "../queries";
import { formatPages } from "./summary-list";

// The Document's Key Concepts (on /documents/[id]/nokkelbegreper), in
// stored order (first appearance in the Document), each with its source
// pages. Term and definition carry the `lang` of the job that wrote them;
// the page references are UI text (nb). Story 2.5: each concept sits in a
// small bordered card with its verification badge top-right and, when
// unverified, the reason under the definition and the amber left border.
// The badges show the state at page load (decision 3).

export const EMPTY_KEY_CONCEPTS = "Ingen nøkkelbegreper ennå.";

export function KeyConceptList({ concepts }: { concepts: KeyConceptView[] }) {
  if (concepts.length === 0) {
    return <p className="text-muted-foreground">{EMPTY_KEY_CONCEPTS}</p>;
  }
  return (
    <dl className="flex flex-col gap-3">
      {concepts.map((concept) => {
        const unverified = concept.verificationStatus === "unverified";
        return (
          // A grid keeps dt/dd direct children of the group (valid <dl>):
          // the term and the badge on the first row, then the definition
          // and the reason across the card.
          <div
            key={concept.id}
            className={itemCardClass(unverified, "grid grid-cols-[1fr_auto] gap-x-3 gap-y-1")}
          >
            <dt className="font-medium" lang={concept.lang}>
              {concept.term}
            </dt>
            <dd>
              <VerificationBadge
                status={concept.verificationStatus}
                jobEnded={concept.jobEnded}
                editedByUser={concept.editedByUser}
              />
            </dd>
            <dd className="col-span-2">
              <span lang={concept.lang}>{concept.definition}</span>{" "}
              <span className="text-sm text-muted-foreground" lang="nb">
                ({formatPages(concept.sourcePages)})
              </span>
            </dd>
            {unverified && concept.unverifiedReason && (
              <dd className="col-span-2">
                <UnverifiedReason reason={concept.unverifiedReason} lang={concept.lang} />
              </dd>
            )}
          </div>
        );
      })}
    </dl>
  );
}
