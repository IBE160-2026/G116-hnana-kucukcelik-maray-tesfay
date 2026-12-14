# AI Study Buddy

![Dokumentsiden i AI Study Buddy, med studiemateriell, verifiseringsmerker og kildehenvisninger](.docs/skjermbilder/dokumentside.png)

Studieassistent laget i emnet IBE160. Studenten laster opp eget pensum (PDF, .txt, .md) i et kurs og får sammendrag, nøkkelbegreper, flashcards og quiz. Hvert element har en kildehenvisning til siden det kommer fra, og en kvalitetssjekk merker elementer som ikke støttes av teksten. Appen har også repetisjon, svake punkter, quizhistorikk og «Spør dokumentet».

Teknologi: Next.js 16 (App Router), Supabase (Postgres med RLS, Auth, Storage), Claude (Anthropic) for KI, Tailwind og shadcn/ui. Appen kjører på Vercel.

Planlegging og beslutninger ligger i `.docs/`: PRD, UX, arkitektur, epics, én spec per story og `deferred-work.md` med kjente begrensninger.

## Krav

Appen kan kjøres på to måter:

- Lokalt uten kontoer: Node.js 24 og Docker Desktop (se «Kjøre lokalt uten våre nøkler»).
- Med egne skykontoer og ekte KI: i tillegg et Supabase-prosjekt for utvikling (og et eget for prod) og en Anthropic-API-nøkkel.

Andre krav:

- Node.js 24 (rapportskriptet bruker `--env-file`)
- Microsoft Edge for E2E-testene (Firefox og WebKit installeres med `npx playwright install firefox webkit`)

### Programmer du trenger

| Program | Brukes til | Versjon | Installeres av deg eller av prosjektet |
|---|---|---|---|
| Node.js (med npm) | Appen, testene, skriptene og den falske Claude-serveren | 24 | Deg |
| Docker Desktop | Supabase lokalt (`npx supabase start`) | Testet med Docker 29.8.2 | Deg |
| Supabase CLI | Migrasjoner og Supabase lokalt | 2.121.0 | Prosjektet (`npm install`) |
| Playwright | E2E-testene | 1.64.1 | Prosjektet (`npm install`) |
| Microsoft Edge | Nettleseren E2E-testene kjører i | – | Deg |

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

## Kjøre lokalt uten våre nøkler

Appen kan kjøres på din egen maskin med Supabase i Docker og den falske Claude-serveren fra E2E-testene. Du trenger ingen Supabase- eller Anthropic-konto. KI-svarene er faste testsvar, ikke ekte generering.

1. Start Docker Desktop. Kjør så i prosjektmappen:

   ```
   npm install
   npx supabase start
   ```

   `npm install` kan melde om sårbarheter. De ligger i utviklingsverktøy (ESLint) og er ikke med i appen som kjører.

   På Windows: Hvis PowerShell svarer «running scripts is disabled on this system», bruk `npm.cmd` og `npx.cmd` i stedet for `npm` og `npx`, eller bruk Ledetekst (cmd). Hvis `npm install` endrer `package-lock.json`, skal den endringen ikke committes.

   Første gang lastes Docker-bildene ned. Alle migrasjonene i `supabase/migrations/` kjøres. Meldingen `no files matched pattern: supabase/seed.sql` stopper ikke oppstarten; prosjektet har ingen seed-data.

2. Vis de lokale verdiene med `npx supabase status -o env`, og lag filen `.env.development.local` i prosjektmappen (den er git-ignorert). De samme verdiene vises også når `npx supabase start` er ferdig, men der heter de «Project URL», «Publishable» og «Secret». Filen skal se slik ut:

   ```
   NEXT_PUBLIC_SUPABASE_URL=<API_URL>
   NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<PUBLISHABLE_KEY>
   SUPABASE_SECRET_KEY=<SECRET_KEY>
   ANTHROPIC_API_KEY=e2e-dummy-not-a-real-key
   ANTHROPIC_BASE_URL=http://127.0.0.1:4011
   ```

   Den falske serveren godtar bare nøkkelen `e2e-dummy-not-a-real-key`. `npm run dev` leser `.env.development.local` foran `.env.local`, så en eventuell `.env.local` kan bli liggende.

3. Start den falske Claude-serveren og appen i hver sin terminal:

   ```
   node tests/e2e/fake-anthropic-server.mjs   # http://127.0.0.1:4011
   npm run dev                                # http://localhost:3000
   ```

   Den falske serveren kan skrive en advarsel om `MODULE_TYPELESS_PACKAGE_JSON`. Den er ufarlig og kan ignoreres.

   Begge må kjøre samtidig, så la den første terminalen stå åpen. Du kan sjekke at den falske serveren kjører ved å åpne http://127.0.0.1:4011/health, som skal vise «ok». Hvis du lager eller endrer `.env.development.local` etter at appen er startet, må du stoppe appen (Ctrl+C) og starte den på nytt med `npm run dev`. Feiler genereringen av studiemateriell, er det oftest en av disse to tingene.

4. Registrer en bruker på http://localhost:3000. E-postbekreftelse er slått av lokalt. Lag et kurs, last opp en PDF og lag studiemateriell. Den falske serveren har faste svar som viser til sidene 1–3, så PDF-en bør ha 3–10 sider. Grensen på 10 sider er lest ut av koden: større dokumenter gir feil i flashcard-steget. Flyten er testet med en PDF på 3 sider: registrering, opplasting, studiemateriell, quiz og «Spør dokumentet». Studiemateriellet er det samme faste testinnholdet uansett dokument, så kvalitetssjekken merker det meste som «Ikke verifisert». Flervalgsspørsmål i quizen virker. Tilbakemelding på kortsvar støttes ikke av den falske serveren og gir en feilmelding. «Spør dokumentet» svarer med teksten på side 1. Med flere enn 10 sider stopper flashcard-steget med «tidsgrense – prøv igjen», selv om dokumentet står som «Klar». Den falske serveren svarer alltid med det samme norske testinnholdet (skrevet uten æ, ø og å). Velg derfor norsk som språk. Velger du engelsk, blir begrunnelsene for «Ikke verifisert» engelske mens innholdet er norsk.

**Med ekte KI:** Sett `ANTHROPIC_API_KEY` i `.env.development.local` til din egen nøkkel, og fjern linjen `ANTHROPIC_BASE_URL`. Dette er samme KI-oppsett som appen bruker i drift, men kombinasjonen lokal Supabase og ekte nøkkel er ikke prøvd av oss.

5. Stopp appen og den falske serveren med Ctrl+C. Stopp Supabase og slett de lokale dataene med `npx supabase stop --no-backup`. Slett `.env.development.local` når du er ferdig.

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

Uten egne kontoer (prøvd i en kopi av repoet uten `.env`-filer) går `npx vitest run tests/unit tests/security`, `npx tsc --noEmit` og `npm run lint` gjennom. Unntaket er `tests/security/client-bundle.test.ts`, som sjekker den bygde appen og feiler hvis `npm run build` ikke er kjørt først. Testene i `tests/auth`, `tests/proxy` og `tests/isolation` trenger `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` og `SUPABASE_SECRET_KEY`, og vi kjører dem mot dev-prosjektet. E2E-testene stopper hvis Supabase-URL-en ikke er `<SUPABASE_DEV_PROJECT_REF>.supabase.co`, så de krever et dev-prosjekt i skyen.

## Kostnads- og kvalitetsrapport

```
node --env-file=.env.local scripts/generation-job-report.mjs                                   # dev
node --env-file=.env.local --env-file=.env.prod.local scripts/generation-job-report.mjs prod   # prod, read-only
```

## Utrulling

`main` deployes automatisk til Vercel. Miljøvariablene settes i Vercel-prosjektet.

## Mappestruktur

| Mappe | Innhold |
|---|---|
| `app/` | Sidene og rutene (Next.js App Router) |
| `components/` | Felles komponenter: header, innloggingsskjemaer og `ui/` (shadcn/ui) |
| `features/` | Appens funksjoner, én mappe per område: kurs, dokumenter, generering, materiell, quiz, repetisjon, svake punkter, «Spør dokumentet» og konto |
| `lib/` | KI-klienten og kallene til Claude (`lib/ai/`), Supabase-klientene (`lib/supabase/`) og små hjelpefunksjoner |
| `supabase/` | Supabase-konfigurasjonen og databasemigrasjonene |
| `tests/` | Enhets-, sikkerhets-, auth-, proxy-, isolasjons- og E2E-tester |
| `scripts/` | Rapportskriptet for kostnad og kvalitet |
| `.docs/` | Planlegging, specs, verifisering, KI-logg, prompter og skjermbilder |
| `.logs/` | Sesjonslogger, én mappe per bruker |
| `.claude/` | Skills og agenter for Claude Code: BMad, Impeccable og sesjonslogg |
| `_bmad/` | Konfigurasjon og skript for BMad-metoden |

## Prosess og dokumentasjon

Planlegging (`.docs/planning-artifacts/`):

- [Product brief](.docs/planning-artifacts/product-brief.md)
- [PRD](.docs/planning-artifacts/prds/prd-ai-study-buddy-2026-10-16/prd.md)
- UX: [DESIGN.md](.docs/planning-artifacts/ux-designs/ux-ai-study-buddy-2026-10-19/DESIGN.md), [EXPERIENCE.md](.docs/planning-artifacts/ux-designs/ux-ai-study-buddy-2026-10-19/EXPERIENCE.md) og [designretningene](.docs/planning-artifacts/ux-designs/design-directions-2026-12-11/README.md)
- Arkitektur: [ARCHITECTURE-SPINE.md](.docs/planning-artifacts/architecture/architecture-ai-study-buddy-2026-10-19/ARCHITECTURE-SPINE.md) og [technology.md](.docs/planning-artifacts/architecture/technology.md)
- [Epics og stories](.docs/planning-artifacts/epics.md)

Gjennomføring (`.docs/implementation-artifacts/`):

- [Én spec per story](.docs/implementation-artifacts/) (`spec-*.md`), hver med en «Review Triage Log» fra gjennomgangen med tre reviewere
- [sprint-status.yaml](.docs/implementation-artifacts/sprint-status.yaml): status for epics og stories
- [fr-verification.md](.docs/implementation-artifacts/fr-verification.md): verifisering av funksjonskravene FR-1 til FR-32
- [readiness-check-retroactive.md](.docs/implementation-artifacts/readiness-check-retroactive.md): readiness-sjekken, kjørt i etterkant
- [sm5-user-test.md](.docs/implementation-artifacts/sm5-user-test.md): brukertest med fem medstudenter
- [design-audit-impeccable.md](.docs/implementation-artifacts/design-audit-impeccable.md): designvurdering med Impeccable
- [deferred-work.md](.docs/implementation-artifacts/deferred-work.md): kjente begrensninger og utsatt arbeid

KI-bruk:

- [.docs/ai-use-log.md](.docs/ai-use-log.md): hva KI gjorde og hva vi gjorde, per story og oppgave
- [.docs/prompts/](.docs/prompts/README.md): promptene fra Claude Code-øktene, hentet ut fra de lokale øktfilene
- [.logs/](.logs/): sesjonslogger

## Historikk

Appen ble utviklet i et eget repo fra 27.10.2026 og flyttet inn i dette repoet 12.12.2026 med full commit-historikk (merge-commit `392622b`). Commit-datoene viser derfor når arbeidet faktisk ble gjort.

## Om gruppen (opprinnelig README)

# G116 — g9

Gruppeprosjekt i **IBE160 Programmering med KI** ved Høgskolen i Molde, høsten 2026 (15 studiepoeng).

Repoet inneholder gruppens applikasjon og dokumentasjon av utvikling, testing og kvalitetssikring med KI.

## Medlemmer

- Mohammed A Hnana
- Bedirhan Kucukcelik
- Karim A Maray
- yonatan Tesfay
