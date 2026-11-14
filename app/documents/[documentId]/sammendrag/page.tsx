import { SummaryList, listSummarySections } from "@/features/generation";
import { MaterialShell, type MaterialParams } from "../material-shell";

// The Document's summaries (Story 2.3: moved here from the Document page),
// opened from the "Sammendrag" step's "Åpne" link.
export default function SummariesPage({ params }: { params: MaterialParams }) {
  return (
    <MaterialShell
      params={params}
      title="Sammendrag"
      render={async (supabase, document) => (
        <SummaryList sections={await listSummarySections(supabase, document.id)} />
      )}
    />
  );
}
