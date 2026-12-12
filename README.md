# AI Study Buddy

Studieassistent laget i emnet IBE160. Studenten laster opp eget pensum (PDF, .txt, .md) i et kurs og får sammendrag, nøkkelbegreper, flashcards og quiz. Hvert element har en kildehenvisning til siden det kommer fra, og en kvalitetssjekk merker elementer som ikke støttes av teksten. Appen har også repetisjon, svake punkter, quizhistorikk og «Spør dokumentet».

Teknologi: Next.js 16 (App Router), Supabase (Postgres med RLS, Auth, Storage), Claude (Anthropic) for KI, Tailwind og shadcn/ui. Appen kjører på Vercel.

Planlegging og beslutninger ligger i `.docs/`: PRD, UX, arkitektur, epics, én spec per story og `deferred-work.md` med kjente begrensninger.

## Krav

- Node.js 24 (rapportskriptet bruker `--env-file`)
- Et Supabase-prosjekt for utvikling (og et eget for prod)
- En Anthropic-API-nøkkel
- Microsoft Edge for E2E-testene (Firefox og WebKit installeres med `npx playwright install firefox webkit`)

## Miljøvariabler

Kopier `.env.example` til `.env.local` og fyll inn verdiene. Filen skal aldri committes.

| Variabel | Hvor du finner den | Brukes til |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase → Project Settings → API | Appen |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase → API Keys (publishable) | Appen |
| `SUPABASE_SECRET_KEY` | Supabase → API Keys (secret) | Server (kontosletting), testopprydding |
| `ANTHROPIC_API_KEY` | console.anthropic.com | Generering, tilbakemelding, Q&A |
| `AI_MODEL` (valgfri) | – | Overstyrer standardmodellen |
| `SUPABASE_DEV_PROJECT_REF` | Prosjekt-ref-en i URL-en til dev-prosjektet | Migrasjoner, E2E-vern, rapportskriptet |
| `SUPABASE_DB_PASSWORD` | Databasepassordet som ble satt da prosjektet ble opprettet | Supabase CLI (`link`, `db push`) |
| `SUPABASE_ACCESS_TOKEN` | supabase.com → Account → Access Tokens | Rapportskriptet (Management API) |

For prod brukes en egen `.env.prod.local` med de samme Supabase-variablene for prod-prosjektet, og `SUPABASE_PROD_PROJECT_REF` i stedet for dev-ref-en.

## Kjøre lokalt

```
npm install
npm run dev          # http://localhost:3000
```

## Database og migrasjoner

Alle skjemaendringer ligger i `supabase/migrations/` og kjøres med Supabase CLI. CLI-en er koblet til dev til vanlig.

```
npx supabase link --project-ref <dev-ref> -p "<db-passord>"
npx supabase db push --dry-run -p "<db-passord>"   # se hva som kjøres
npx supabase db push -p "<db-passord>"
npx supabase gen types typescript --linked --schema public > lib/supabase/database.types.ts
```

Prod: koble CLI-en til prod-ref-en, kjør `--dry-run` og deretter `db push`, og koble tilbake til dev. Migrasjonen kjøres i prod før koden som trenger den deployes (se toppteksten i hver migrasjon).

## Tester

- `npm test`: bygger appen og kjører Vitest (enhets-, sikkerhets-, auth- og isolasjonstester). Isolasjonstestene kjører mot dev-prosjektet med Claude mocket og sletter testbrukerne sine selv.
  - Supabase begrenser registreringer per IP (omtrent 30 per 5 minutter). Vent noen minutter mellom to fulle kjøringer, ellers feiler `beforeAll` med `over_request_rate_limit`.
  - Testen «the cap holds under parallel submissions» i `tests/isolation/short-answer.test.ts` er kjent som ustabil (se `deferred-work.md`).
- `npm run test:e2e`: Playwright mot dev, med en falsk Claude-server. Den ekte API-nøkkelen brukes aldri, og kjøringen stopper hvis Supabase-URL-en ikke er dev. Standard er Edge, Firefox og WebKit, men kjerneflyten kjøres bare i Edge. Med `E2E_CORE_ALL_ENGINES=1` kjøres kjerneflyten i alle tre.
- `npx tsc --noEmit` og `npm run lint`.

## Kostnads- og kvalitetsrapport

```
node --env-file=.env.local scripts/generation-job-report.mjs                                   # dev
node --env-file=.env.local --env-file=.env.prod.local scripts/generation-job-report.mjs prod   # prod, read-only
```

## Utrulling

`main` deployes automatisk til Vercel. Miljøvariablene settes i Vercel-prosjektet.

## Om gruppen (opprinnelig README)

# G116 — g9

Gruppeprosjekt i **IBE160 Programmering med KI** ved Høgskolen i Molde, høsten 2026 (15 studiepoeng).

Repoet inneholder gruppens applikasjon og dokumentasjon av utvikling, testing og kvalitetssikring med KI.

## Medlemmer

- Mohammed A Hnana
- Bedirhan Kucukcelik
- Karim A Maray
- yonatan Tesfay
