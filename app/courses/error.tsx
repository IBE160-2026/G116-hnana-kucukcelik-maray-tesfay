"use client";

import { AppHeader } from "@/components/app-header";
import { Button } from "@/components/ui/button";

// Error boundary for /courses and /courses/[courseId]: a database or network
// error while loading Courses never shows Next's raw (English) error page.
export default function CoursesError({ reset }: { reset: () => void }) {
  return (
    <main className="min-h-svh flex flex-col">
      <AppHeader />
      <section className="mx-auto flex w-full max-w-5xl flex-1 flex-col items-start gap-4 px-4 py-10">
        <p role="alert" className="text-destructive-text">
          Noe gikk galt. Prøv igjen.
        </p>
        <Button variant="outline" onClick={() => reset()}>
          Prøv igjen
        </Button>
      </section>
    </main>
  );
}
