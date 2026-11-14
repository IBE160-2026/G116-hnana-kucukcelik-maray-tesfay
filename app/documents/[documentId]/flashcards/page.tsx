import { FlashcardList, listFlashcards } from "@/features/generation";
import { MaterialShell, type MaterialParams } from "../material-shell";

// The Document's Flashcards (Story 2.3, FR13), opened from the "Flashcards"
// step's "Åpne" link. Review with marks is Epic 3.
export default function FlashcardsPage({ params }: { params: MaterialParams }) {
  return (
    <MaterialShell
      params={params}
      title="Flashcards"
      render={async (supabase, document) => (
        <FlashcardList cards={await listFlashcards(supabase, document.id)} />
      )}
    />
  );
}
