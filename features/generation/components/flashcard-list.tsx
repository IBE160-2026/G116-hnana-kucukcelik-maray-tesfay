import {
  DeleteItemButton,
  EditFlashcardButton,
  EditedByYou,
  ItemFooter,
  ItemSourceChip,
  UnverifiedReason,
  VerificationBadge,
  itemCardClass,
} from "@/features/material";
import type { ReactNode } from "react";
import type { FlashcardView } from "../queries";

// The Document's Flashcards (on /documents/[id]/flashcards), in stored
// order, front and back with the card's source pages. Review with marks is
// Epic 3. Card text carries the `lang` of the job that wrote it; labels and
// page references are UI text (nb). Story 2.5: the card's verification
// badge top-right and, when unverified, the reason and the amber left
// border; the state at page load (no live refresh here, decision 3).
// Story 2.6: the source pages are a SourceChip at the bottom of the card,
// which opens the source view with this card pinned next to the page
// (Decision 7); the pinned copy's own chip only switches the page.
// Story 4.1 + 4.2: "Rediger" and "Slett" next to the chip of each card (not
// on the pinned copy), and "Redigert av deg" under the badge of an edited
// card.

export const EMPTY_FLASHCARDS = "Ingen flashcards ennå.";

export function FlashcardList({ cards }: { cards: FlashcardView[] }) {
  if (cards.length === 0) {
    return <p className="text-muted-foreground">{EMPTY_FLASHCARDS}</p>;
  }
  return (
    <ol className="flex flex-col gap-3">
      {cards.map((card, index) => {
        const cardClass = itemCardClass(card.verificationStatus === "unverified");
        const pinned = (
          <div className={cardClass}>
            <FlashcardContent
              card={card}
              number={index + 1}
              chip={<ItemSourceChip sourcePages={card.sourcePages} />}
            />
          </div>
        );
        return (
          <li key={card.id} className={cardClass}>
            <FlashcardContent
              card={card}
              number={index + 1}
              chip={<ItemSourceChip sourcePages={card.sourcePages} item={pinned} />}
              actions={
                <>
                  <EditFlashcardButton id={card.id} front={card.front} back={card.back} lang={card.lang} />
                  <DeleteItemButton kind="flashcard" id={card.id} />
                </>
              }
            />
          </li>
        );
      })}
    </ol>
  );
}

/** One card: front, back, badge, reason, source chip and actions. */
function FlashcardContent({
  card,
  number,
  chip,
  actions,
}: {
  card: FlashcardView;
  number: number;
  chip: ReactNode;
  /** "Rediger" and "Slett"; left out on the pinned copy. */
  actions?: ReactNode;
}) {
  const unverified = card.verificationStatus === "unverified";
  return (
    <article className="flex flex-col gap-2" aria-label={`Kort ${number}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs uppercase text-muted-foreground">Forside</p>
          <p className="break-words font-medium" lang={card.lang}>
            {card.front}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <VerificationBadge
            status={card.verificationStatus}
            jobEnded={card.jobEnded}
            editedByUser={card.editedByUser}
          />
          <EditedByYou status={card.verificationStatus} jobEnded={card.jobEnded} editedByUser={card.editedByUser} />
        </div>
      </div>
      <div>
        <p className="text-xs uppercase text-muted-foreground">Bakside</p>
        <p className="break-words" lang={card.lang}>
          {card.back}
        </p>
      </div>
      {unverified && card.unverifiedReason && (
        <UnverifiedReason reason={card.unverifiedReason} lang={card.lang} />
      )}
      <ItemFooter chip={chip} actions={actions} />
    </article>
  );
}
