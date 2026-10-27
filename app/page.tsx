import { Button } from "@/components/ui/button";
import { ThemeSwitcher } from "@/components/theme-switcher";
import Link from "next/link";

export default function Home() {
  return (
    <main className="min-h-svh flex flex-col">
      <header className="w-full border-b border-b-foreground/10">
        <div className="mx-auto flex h-16 w-full max-w-5xl items-center justify-between px-4">
          <Link href="/" className="font-semibold">
            AI Study Buddy
          </Link>
          <ThemeSwitcher />
        </div>
      </header>
      <section className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center gap-6 px-4 py-16 text-center">
        <h1 className="text-3xl font-bold sm:text-4xl">AI Study Buddy</h1>
        <p className="text-muted-foreground">
          Last opp pensum og øv med oppsummeringer, flashcards og quiz.
        </p>
        <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
          <Button asChild>
            <Link href="/auth/login">Logg inn</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/auth/sign-up">Registrer deg</Link>
          </Button>
        </div>
      </section>
    </main>
  );
}
