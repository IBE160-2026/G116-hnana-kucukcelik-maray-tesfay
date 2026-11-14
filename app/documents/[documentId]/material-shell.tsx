import { AppHeader } from "@/components/app-header";
import { getDocument, type DocumentDetails } from "@/features/documents";
import { createClient } from "@/lib/supabase/server";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";

// The shared frame of the material routes (Story 2.3: /sammendrag,
// /nokkelbegreper, /flashcards): the app header, a back link to the
// Document and a heading. Unknown, foreign (RLS hides them) and malformed
// ids all end in notFound(). Not a route file (no special name).

export type MaterialParams = Promise<{ documentId: string }>;

type Supabase = Awaited<ReturnType<typeof createClient>>;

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
    <>
      <Link
        href={`/documents/${document.id}`}
        className="text-sm underline-offset-4 hover:underline"
      >
        Tilbake til dokumentet
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">{title}</h1>
        <p className="break-words text-sm text-muted-foreground">{document.file_name}</p>
      </div>
      {content}
    </>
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
      <section className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 px-4 py-10">
        <Suspense fallback={<p className="text-muted-foreground">Laster …</p>}>
          <MaterialContent {...props} />
        </Suspense>
      </section>
    </main>
  );
}
