import { Button } from "@/components/ui/button";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { UPLOAD_LIMITS } from "@/features/documents";
import { VerificationBadge } from "@/features/material";
import Link from "next/link";

// The landing page for a logged-out visitor (Minimal+, 2026-12-11; DESIGN.md
// and EXPERIENCE.md): what the app does, why it can be trusted (every item
// shows its source page and is checked against the text), the two real
// verification badges as an example, "Logg inn" / "Registrer deg", three
// numbered steps and a short note on data processing.

const STEPS = [
  {
    title: "Last opp forelesningene",
    text: `PDF, .txt eller .md, opptil ${UPLOAD_LIMITS.maxPages} sider per fil.`,
  },
  {
    title: "Få studiemateriell",
    text: "Sammendrag, nøkkelbegreper, kort og quiz, på norsk eller engelsk.",
  },
  {
    title: "Sjekk kilden",
    text: "Trykk på «s. 12» og se siden punktet kommer fra.",
  },
];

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
      <section className="mx-auto flex w-full max-w-2xl flex-col items-center gap-5 px-4 pb-12 pt-16 text-center sm:pt-20">
        <h1 className="text-4xl font-bold tracking-tight text-balance sm:text-5xl">
          AI Study Buddy
        </h1>
        <p className="text-lg">Last opp pensum og øv med sammendrag, kort og quiz.</p>
        <p className="max-w-xl text-muted-foreground">
          Alt du øver på lages fra dine egne filer. Hvert punkt viser hvilken side det kommer
          fra, og vi sjekker innholdet mot teksten. Det vi ikke finner igjen, merkes «Ikke
          verifisert», med en grunn.
        </p>
        <div role="group" aria-label="Eksempel på merkene" className="flex flex-wrap justify-center gap-2">
          <VerificationBadge status="verified" jobEnded editedByUser={false} />
          <VerificationBadge status="unverified" jobEnded editedByUser={false} />
        </div>
        <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
          <Button asChild size="lg">
            <Link href="/auth/login">Logg inn</Link>
          </Button>
          <Button asChild variant="outline" size="lg">
            <Link href="/auth/sign-up">Registrer deg</Link>
          </Button>
        </div>
      </section>
      <div className="mx-auto w-full max-w-5xl px-4">
        <ol className="grid gap-6 border-t py-10 sm:grid-cols-3 sm:gap-10">
          {STEPS.map((step, index) => (
            <li key={step.title} className="flex flex-col gap-1">
              <span aria-hidden="true" className="font-bold tabular-nums text-primary">
                {index + 1}
              </span>
              <h2 className="font-semibold">{step.title}</h2>
              <p className="text-muted-foreground">{step.text}</p>
            </li>
          ))}
        </ol>
      </div>
      <p className="mx-auto w-full max-w-5xl px-4 pb-12 text-sm text-muted-foreground">
        Når du laster opp, sendes innholdet til Anthropic for å lage studiemateriellet. Du får
        lese mer om databehandling før første opplasting.
      </p>
    </main>
  );
}
