import { UnverifiedReason, VerificationBadge, itemCardClass } from "@/features/material";
import type { FlashcardView } from "../queries";
import { formatPages } from "./summary-list";

// The Document's Flashcards (on /documents/[id]/flashcards), in stored
// order, front and back with the card's source pages. Review with marks is
// Epic 3. Card text carries the `lang` of the job that wrote it; labels and
// page references are UI text (nb). Story 2.5: the card's verification
// badge top-right and, when unverified, the reason and the amber left
// border; the state at page load (no live refresh here, decision 3).

export const EMPTY_FLASHCARDS = "Ingen flashcards ennå.";

export function FlashcardList({ cards }: { cards: FlashcardView[] }) {
  if (cards.length === 0) {
    return <p className="text-muted-foreground">{EMPTY_FLASHCARDS}</p>;
  }
  return (
    <ol className="flex flex-col gap-3">
      {cards.map((card, index) => {
        const unverified = card.verificationStatus === "unverified";
        return (
          <li key={card.id} className={itemCardClass(unverified)}>
            <article className="flex flex-col gap-2" aria-label={`Kort ${index + 1}`}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs uppercase text-muted-foreground">Forside</p>
                  <p className="font-medium" lang={card.lang}>
                    {card.front}
                  </p>
                </div>
                <VerificationBadge
                  status={card.verificationStatus}
                  jobEnded={card.jobEnded}
                  editedByUser={card.editedByUser}
                />
              </div>
              <div>
                <p className="text-xs uppercase text-muted-foreground">Bakside</p>
                <p lang={card.lang}>{card.back}</p>
              </div>
              <p className="text-sm text-muted-foreground">{formatPages(card.sourcePages)}</p>
              {unverified && card.unverifiedReason && (
                <UnverifiedReason reason={card.unverifiedReason} lang={card.lang} />
              )}
            </article>
          </li>
        );
      })}
    </ol>
  );
}
