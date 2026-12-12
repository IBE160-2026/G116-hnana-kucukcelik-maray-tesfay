import { QA_TITLE, QaSession } from "@/features/qa";
import { groundingLanguageOf } from "@/lib/ai";
import { MaterialShell, type MaterialParams } from "../material-shell";

// "Spør dokumentet" (Story 6.1 + 6.2, FR30-FR32; spec 6 Decision 4): the
// Document Q&A page, opened from the Document page. MaterialShell gives the
// back link, the heading, the file name and the source view (split view on
// >= lg, a full-screen Sheet below), so an Answer's source chip opens the
// page with the Answer pinned. Only a ready Document has a session; the
// Server Action checks it again. The Answer is written in the Document's
// detected language (Decision 2).

// The Server Action waits for one Claude call (30 s limit, Decision 8).
export const maxDuration = 60;

export default function AskDocumentPage({ params }: { params: MaterialParams }) {
  return (
    <MaterialShell
      params={params}
      title={QA_TITLE}
      render={async (_supabase, document) =>
        document.status === "ready" ? (
          // The same rule the Server Action uses for the Answer (review B6).
          <QaSession documentId={document.id} lang={groundingLanguageOf(document.detected_language)} />
        ) : (
          <p className="text-muted-foreground">Dokumentet er ikke klart ennå.</p>
        )
      }
    />
  );
}
