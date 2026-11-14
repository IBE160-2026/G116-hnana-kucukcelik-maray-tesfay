import { KeyConceptList, listKeyConcepts } from "@/features/generation";
import { MaterialShell, type MaterialParams } from "../material-shell";

// The Document's Key Concepts (Story 2.3, FR12), opened from the
// "Nøkkelbegreper" step's "Åpne" link.
export default function KeyConceptsPage({ params }: { params: MaterialParams }) {
  return (
    <MaterialShell
      params={params}
      title="Nøkkelbegreper"
      render={async (supabase, document) => (
        <KeyConceptList concepts={await listKeyConcepts(supabase, document.id)} />
      )}
    />
  );
}
