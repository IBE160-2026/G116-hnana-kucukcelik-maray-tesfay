import {
  DeleteItemButton,
  EditKeyConceptButton,
  EditedByYou,
  ItemFooter,
  ItemSourceChip,
  UnverifiedReason,
  VerificationBadge,
  itemCardClass,
} from "@/features/material";
import type { ReactNode } from "react";
import type { KeyConceptView } from "../queries";

// The Document's Key Concepts (on /documents/[id]/nokkelbegreper), in
// stored order (first appearance in the Document), each with its source
// pages. Term and definition carry the `lang` of the job that wrote them;
// the page references are UI text (nb). Story 2.5: each concept sits in a
// small bordered card with its verification badge top-right and, when
// unverified, the reason under the definition and the amber left border.
// The badges show the state at page load (decision 3). Story 2.6: the
// source pages are a SourceChip at the bottom of the card, which opens the
// source view with this card pinned next to the page (Decision 7).
// Story 4.1 + 4.2: "Rediger" and "Slett" next to the chip of each card (not
// on the pinned copy), and "Redigert av deg" under the badge of an edited
// concept.

export const EMPTY_KEY_CONCEPTS = "Ingen nøkkelbegreper ennå.";

const CARD_LAYOUT = "grid grid-cols-[1fr_auto] gap-x-3 gap-y-1";

export function KeyConceptList({ concepts }: { concepts: KeyConceptView[] }) {
  if (concepts.length === 0) {
    return <p className="text-muted-foreground">{EMPTY_KEY_CONCEPTS}</p>;
  }
  return (
    <dl className="flex flex-col gap-3">
      {concepts.map((concept) => {
        const cardClass = itemCardClass(concept.verificationStatus === "unverified", CARD_LAYOUT);
        // Pinned on its own, the card is a <dl> of its own (valid dt/dd).
        const pinned = (
          <dl className={cardClass}>
            <KeyConceptContent
              concept={concept}
              chip={<ItemSourceChip sourcePages={concept.sourcePages} />}
            />
          </dl>
        );
        return (
          // A grid keeps dt/dd direct children of the group (valid <dl>):
          // the term and the badge on the first row, then the definition,
          // the reason and the source chip across the card.
          <div key={concept.id} className={cardClass}>
            <KeyConceptContent
              concept={concept}
              chip={<ItemSourceChip sourcePages={concept.sourcePages} item={pinned} />}
              actions={
                <>
                  <EditKeyConceptButton
                    id={concept.id}
                    term={concept.term}
                    definition={concept.definition}
                    lang={concept.lang}
                  />
                  <DeleteItemButton kind="key_concept" id={concept.id} />
                </>
              }
            />
          </div>
        );
      })}
    </dl>
  );
}

/** One concept's dt/dd content: term, badge, definition, reason, chip and actions. */
function KeyConceptContent({
  concept,
  chip,
  actions,
}: {
  concept: KeyConceptView;
  chip: ReactNode;
  /** "Rediger" and "Slett"; left out on the pinned copy. */
  actions?: ReactNode;
}) {
  const unverified = concept.verificationStatus === "unverified";
  return (
    <>
      <dt className="min-w-0 break-words font-medium" lang={concept.lang}>
        {concept.term}
      </dt>
      <dd className="flex flex-col items-end gap-1">
        <VerificationBadge
          status={concept.verificationStatus}
          jobEnded={concept.jobEnded}
          editedByUser={concept.editedByUser}
        />
        <EditedByYou status={concept.verificationStatus} jobEnded={concept.jobEnded} editedByUser={concept.editedByUser} />
      </dd>
      <dd className="col-span-2 min-w-0 break-words" lang={concept.lang}>
        {concept.definition}
      </dd>
      {unverified && concept.unverifiedReason && (
        <dd className="col-span-2">
          <UnverifiedReason reason={concept.unverifiedReason} lang={concept.lang} />
        </dd>
      )}
      <dd className="col-span-2">
        <ItemFooter chip={chip} actions={actions} />
      </dd>
    </>
  );
}
