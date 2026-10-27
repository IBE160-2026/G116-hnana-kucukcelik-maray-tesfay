import { LogoutButton } from "@/components/logout-button";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { createClient } from "@/lib/supabase/server";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";

// proxy.ts already redirects logged-out visitors; check again on the server
// before rendering anything that belongs to the user.
async function CoursesContent() {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims) {
    redirect("/auth/login");
  }

  return (
    <p className="text-muted-foreground">
      Du har ingen kurs ennå. Snart kan du opprette kurs og laste opp pensum
      her.
    </p>
  );
}

export default function CoursesPage() {
  return (
    <main className="min-h-svh flex flex-col">
      <header className="w-full border-b border-b-foreground/10">
        <div className="mx-auto flex h-16 w-full max-w-5xl items-center justify-between gap-4 px-4">
          <Link href="/courses" className="font-semibold">
            AI Study Buddy
          </Link>
          <div className="flex items-center gap-2">
            <ThemeSwitcher />
            <LogoutButton />
          </div>
        </div>
      </header>
      <section className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 px-4 py-10">
        <h1 className="text-2xl font-bold">Kursene dine</h1>
        <Suspense
          fallback={<p className="text-muted-foreground">Laster …</p>}
        >
          <CoursesContent />
        </Suspense>
      </section>
    </main>
  );
}
