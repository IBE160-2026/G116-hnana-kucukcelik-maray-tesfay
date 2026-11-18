import { FlashcardList, listFlashcards } from "@/features/generation";
import { StartReviewLink } from "@/features/review";
import { MaterialShell, type MaterialParams } from "../material-shell";

// The Document's Flashcards (Story 2.3, FR13), opened from the "Flashcards"
// step's "Åpne" link. Story 3.1: "Start repetisjon" at the top opens the
// review on its own route, shown only when the Document has at least one
// card (StartReviewLink).
export default function FlashcardsPage({ params }: { params: MaterialParams }) {
  return (
    <MaterialShell
      params={params}
      title="Flashcards"
      render={async (supabase, document) => {
        const cards = await listFlashcards(supabase, document.id);
        return (
          <>
            <StartReviewLink documentId={document.id} cardCount={cards.length} />
            <FlashcardList cards={cards} />
          </>
        );
      }}
    />
  );
}
