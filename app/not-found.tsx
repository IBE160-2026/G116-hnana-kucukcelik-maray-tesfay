import Link from "next/link";

// Shown for unknown routes and for Courses that don't exist or belong to
// someone else (notFound()), so it never reveals which of the two it was.
export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-svh w-full max-w-xl flex-col items-center justify-center gap-4 px-4 text-center">
      <h1 className="text-2xl font-bold">Fant ikke siden</h1>
      <p className="text-muted-foreground">
        Siden finnes ikke, eller så har du ikke tilgang til den.
      </p>
      <Link href="/courses" className="underline underline-offset-4">
        Til kursene dine
      </Link>
    </main>
  );
}
