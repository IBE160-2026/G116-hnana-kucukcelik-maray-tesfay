import { AppHeader } from "@/components/app-header";
import { getDocument, type DocumentDetails } from "@/features/documents";
import { SourceViewProvider, sourceDocumentOf } from "@/features/material";
import { createClient } from "@/lib/supabase/server";
import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";

// The shared frame of the material routes (Story 2.3: /sammendrag,
// /nokkelbegreper, /flashcards): the app header, a back link to the
// Document and a heading. Unknown, foreign (RLS hides them) and malformed
// ids all end in notFound(). Not a route file (no special name).
// Story 2.6: the centred list sits inside the page's SourceViewProvider,
// which on >= lg replaces it with a full-width split view while the source
// view is open (Decision 7), and on < lg opens a Sheet over it.

export type MaterialParams = Promise<{ documentId: string }>;

type Supabase = Awaited<ReturnType<typeof createClient>>;

const SECTION_CLASS = "mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 px-4 py-10";

async function MaterialContent({
  params,
  title,
  render,
}: {
  params: MaterialParams;
  title: string;
  render: (supabase: Supabase, document: DocumentDetails) => Promise<ReactNode>;
}) {
  const { documentId } = await params;
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims) {
    redirect("/auth/login");
  }

  const document = await getDocument(supabase, documentId);
  if (!document) notFound();
  const content = await render(supabase, document);

  return (
    <SourceViewProvider document={sourceDocumentOf(document)} title={title}>
      <section className={SECTION_CLASS}>
        <Link
          href={`/documents/${document.id}`}
          className="inline-flex items-center gap-1 text-sm underline-offset-4 hover:underline"
        >
          <ChevronLeft aria-hidden="true" className="h-4 w-4 shrink-0" />
          Tilbake til dokumentet
        </Link>
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold">{title}</h1>
          <p className="break-words text-sm text-muted-foreground">{document.file_name}</p>
        </div>
        {content}
      </section>
    </SourceViewProvider>
  );
}

export function MaterialShell(props: {
  params: MaterialParams;
  title: string;
  render: (supabase: Supabase, document: DocumentDetails) => Promise<ReactNode>;
}) {
  return (
    <main className="min-h-svh flex flex-col">
      <AppHeader />
      <Suspense
        fallback={
          <section className={SECTION_CLASS}>
            <p className="text-muted-foreground">Laster …</p>
          </section>
        }
      >
        <MaterialContent {...props} />
      </Suspense>
    </main>
  );
}
