import { QuestionList, listQuestions } from "@/features/generation";
import { MaterialShell, type MaterialParams } from "../material-shell";

// The Document's Questions (Story 4.1 + 4.2), opened from "Åpne
// spørsmålene" on the Document page: text and badge only, with "Rediger"
// and "Slett" on each Question.
export default function QuestionsPage({ params }: { params: MaterialParams }) {
  return (
    <MaterialShell
      params={params}
      title="Spørsmål"
      render={async (supabase, document) => (
        <QuestionList questions={await listQuestions(supabase, document.id)} />
      )}
    />
  );
}
