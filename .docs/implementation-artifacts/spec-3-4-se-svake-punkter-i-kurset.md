---
title: 'Story 3.4: Se svake punkter i kurset'
type: 'feature'
created: '2026-11-23'
status: 'done'
route: 'dispatch'
baseline_commit: '7066c79'
review_loop_iteration: 0
context:
  - '{project-root}/.docs/planning-artifacts/epics.md'
  - '{project-root}/.docs/planning-artifacts/prds/prd-ai-study-buddy-2026-10-16/prd.md'
  - '{project-root}/.docs/planning-artifacts/architecture/architecture-ai-study-buddy-2026-10-19/ARCHITECTURE-SPINE.md'
  - '{project-root}/.docs/planning-artifacts/ux-designs/ux-ai-study-buddy-2026-10-19/EXPERIENCE.md'
  - '{project-root}/.docs/planning-artifacts/ux-designs/ux-ai-study-buddy-2026-10-19/DESIGN.md'
  - '{project-root}/.docs/implementation-artifacts/spec-3-2-ta-quiz-med-flervalgssporsmal.md'
  - '{project-root}/.docs/implementation-artifacts/spec-3-3-kortsvar-med-tilbakemelding-fra-ai.md'
  - '{project-root}/supabase/migrations/20261118171725_quiz_attempts.sql'
  - '{project-root}/supabase/migrations/20261119162954_short_answer_feedback.sql'
  - '{project-root}/app/courses/[courseId]/page.tsx'
  - '{project-root}/features/documents/components/document-list.tsx'
  - '{project-root}/features/documents/components/upload-area.tsx'
  - '{project-root}/features/material/components/source-chip.tsx'
  - '{project-root}/features/material/components/source-view.tsx'
  - '{project-root}/features/generation/queries.ts'
  - '{project-root}/lib/ai/client.ts'
  - '{project-root}/lib/ai/call.ts'
  - '{project-root}/lib/ai/summaries.ts'
  - '{project-root}/lib/ai/key-concepts.ts'
  - '{project-root}/lib/ai/flashcards.ts'
  - '{project-root}/lib/ai/quiz.ts'
  - '{project-root}/tests/helpers/supabase.ts'
  - '{project-root}/tests/helpers/pdf.ts'
---

# Story 3.4 — Se svake punkter i kurset

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Historie

**Story 3.4 (epics.md, ordrett):**

> As a student, I want to see which questions I currently get wrong, per Course, so that I
> know what to spend my study time on.
>
> **Given** the Course page **When** the student opens it **Then** it shows the current Weak
> Point count, and the list grouped by Document; each Weak Point links to its Question and its
> SourceChip shows the Document name before the page (FR26, UX-DR5)
>
> **Given** a Weak Point question **When** it is later answered correctly **Then** it
> disappears from the list and the count drops (FR26)
>
> **Given** the Tier 1 core loop **When** the Playwright end-to-end test runs against dev, with
> Claude mocked **Then** register → upload → generate → quiz → Weak Points passes, and the
> result is recorded as PD-2 QA evidence (AD-15, NFR12) **And** the isolation tests cover the
> `weak_points` view

**Omfang for Story 3.4:** denne storyen er en *liste*, ikke en quiz. "Øv på svake punkter"
(FR-27, en egen quiz sammensatt av alle svake punkter) og quiz-historikk med trend ("Svake
punkter: 7 → 3", FR-25) er begge eksplisitt Tier 2/Epic 5 i PRD-en og bygges **ikke** her.
`weak_points`-viewet (AD-9, bygget i Story 3.2 med nøyaktig 3.4s form — `document_id`/
`course_id` inkludert) er den eneste kilden til svake punkter og endres ikke i denne storyen.

## Beslutninger

1. **Sidepanel/Sheet for spørsmålet, ikke en ny side eller bare inline tekst** (brukervalg,
   anbefalt alternativ). Gjenbruker samme visuelle mønster som kildevisningen fra Story 2.6
   (`Sheet`-komponenten, samme bredde-/høyderegler: sidepanel på `≥ lg`, fullskjerm-`Sheet` på
   smal skjerm), men viser spørsmålsinnhold i stedet for en PDF-side. Ingen ny rute.
2. **Panelet viser full, allerede avslørt fasit-informasjon på nytt**, ikke bare
   spørsmålsteksten. Begrunnelse: studiens hele hensikt («vite hva jeg skal bruke tiden på») er
   svekket hvis man ser at man svarte feil uten å få vite hvorfor — og eleven *har* allerede sett
   denne informasjonen én gang, rett etter at hen svarte (AD-9 tillater fasit etter innsendt
   svar). Kolonnenivå-grantene som sperrer `correct_option`/`explanation` for `authenticated` er
   permanente, så klienten kan ikke lese dem på nytt med et vanlig select. Løsning: en ny, smal
   `security definer`-RPC, `weak_point_detail(p_question_id uuid)`, kallbar direkte av
   `authenticated` (ingen admin-klient involvert — samme mønster som `answer_question`, ikke en
   AD-3-sak). Den svarer for **alle spørsmål brukeren har besvart**, uansett om spørsmålet
   fortsatt er et svakt punkt (brukervalg). Den bruker brukerens **siste** svar på spørsmålet,
   med samme sortering som `weak_points`-viewet (`answered_at desc, attempt_id desc`), og
   returnerer:
   - flervalg: `type`, `question`, `options`, `correct_option`, `explanation`, elevens
     `chosen_option`, `verdict`, `answered_at`;
   - kortsvar: `type`, `question`, elevens `answer_text`, `feedback`, `verdict`, `answered_at`.
     **`model_answer` sendes aldri** — videreføring av Story 3.3s regel, uendret, uansett
     tidspunkt.

   Feilkoder (samme konvensjon som 3.2/3.3): `auth.uid() is null` → `28000`. Spørsmålet finnes
   ikke, tilhører en annen bruker, eller brukeren har ingen `question_answers`-rad for det →
   `P0002`, med samme tekst i alle tre tilfeller, slik at ingen kan sjekke om et fremmed
   spørsmål finnes.
3. **Ny modul `features/weak-points`** med `listWeakPoints(supabase, courseId)`: leser
   `weak_points`-viewet filtrert på `course_id` med vanlig brukersesjon (ingen ny RPC for selve
   listen — viewet er allerede `security_invoker`). Viewet har ingen FK-relasjon direkte til
   `documents` (bekreftet mot dev: `PGRST200`), så dokumentnavn og spørsmålsfelter hentes nøstet
   gjennom `questions`, med nøyaktig denne select-strengen:

   ```
   question_id, document_id, answered_at, verdict, questions(question, source_pages, verification_status, unverified_reason, edited_by_user, generation_job_id, documents(file_name))
   ```

   Ingen fasitkolonner (`correct_option`, `explanation`, `model_answer`) er med — et forsøk på
   å nøste dem inn med brukersesjonen gir `42501`. `source_pages` brukes av kildechipen.
   `verification_status`, `unverified_reason`, `edited_by_user` og `generation_job_id` brukes til
   verifiseringsmerket (se Beslutning 13); `jobEnded` hentes med det eksisterende
   `jobInfos`-mønsteret fra `features/generation/queries.ts`. Resultatet returneres gruppert per
   dokument med et totalt antall. **Gruppenøkkelen er viewets egen `document_id`-kolonne**, ikke
   `file_name`: to opplastede filer kan ha samme navn, så `file_name` er bare visningstekst og
   sorteringsnøkkel for gruppene (Beslutning 4).
4. **Sortering:** innad i hver dokumentgruppe nyeste `answered_at` først. Dokumentgruppene
   sorteres i JavaScript (ikke i SQL, siden databasens collation ikke er kjent) med
   `new Intl.Collator("nb", { sensitivity: "base" }).compare` på `file_name`, som gir norsk
   rekkefølge (… Z, Æ, Ø, Å) og ikke skiller på store/små bokstaver, med `document_id` som
   sekundær nøkkel: `collator.compare(a.file_name, b.file_name) ||
   a.document_id.localeCompare(b.document_id)`. Da er rekkefølgen deterministisk også når to
   dokumenter i samme kurs har identisk `file_name`.
5. **Kildechipen utvides med en valgfri `documentName`-prop** som, når satt, viser
   "Kilde: <dokumentnavn>, s. N" (ordrett DESIGN.md-formatet). Komponenten er
   `features/material/components/source-chip.tsx`; prop-en sendes gjennom både `ItemSourceChip`
   og `SourceChip`. Uten prop-en er oppførselen uendret, så eksisterende bruk påvirkes ikke.
   Kommentaren "These lists never mix Documents, so no Document name." oppdateres i samme
   endring.
6. **Ingen live-oppdatering (Realtime) av listen.** Som alle andre lister i appen oppdateres den
   ved navigering/reload, ikke i sanntid. Konsistent med den aksepterte begrensningen fra Story
   2.5.
7. **E2E Claude-mock: en liten, permanent falsk Anthropic-server** (brukervalg, anbefalt
   alternativ), bekreftet empirisk i en teknisk spike 2026-11-23 (rå SDK-strømming, ekte
   `generateQuiz`, og seks feilveier gjennom `structuredCall`, alle 9/9 grønne). Den svarer per
   kalltype ut fra topp-nøkkelen i `output_config.format.schema.properties`: `sections`
   (summaries), `concepts` (key_concepts), `cards` (flashcards), `questions` (quiz), med de faste,
   utregnede svarene i Standardvalg "E2E-fixture og faste svar". Alle andre forespørsler
   (inkludert kortsvars-feedback) besvares med en HTTP-feil, slik at et uventet kall feiler synlig
   i stedet for å gi et tilfeldig svar. Serveren teller forespørsler per kalltype.
8. **E2E-serveren kjører med en bevisst dummy-nøkkel**, aldri den ekte fra `.env.local`.
   `playwright.config.ts` laster `.env.local` med `loadEnvConfig` fra `@next/env` (Playwright
   laster den ikke selv; testen trenger `SUPABASE_SECRET_KEY` til opprydding og `NEXT_PUBLIC_*`
   til bygget). `webServer.env` overstyrer **alltid** `ANTHROPIC_API_KEY` (en kort, åpenbart
   falsk verdi) og `ANTHROPIC_BASE_URL` (den falske serverens adresse). Playwright starter
   serveren med `{ ...process.env, ...webServer.env }`, så overstyringen vinner, og Next sin
   `@next/env` fyller bare inn variabler som ikke allerede er satt og skriver aldri til
   `.env.local`. `reuseExistingServer: false`, slik at Playwright aldri gjenbruker en
   `next dev` med den ekte nøkkelen (opptatt port gir feil i stedet). Ingen env-verdi logges.
9. **Nettleser: `channel: "msedge"`** i `playwright.config.ts`, mot den allerede installerte
   Edge-nettleseren (bekreftet: Edge 158 startet via `@playwright/test` 1.64.1, 0 MB nedlastet) —
   ikke Playwright sin egen nedlastede Chromium. `chrome` som reserve.
10. **E2E-testen er et eget, manuelt script** (`npm run test:e2e`, kjører `playwright test`),
    ikke en del av `npm test` (`next build && vitest run`) og ikke koblet til noen CI (det finnes
    ingen CI i prosjektet). `playwright.config.ts` har `testDir: "tests/e2e"` og
    `testMatch: "*.spec.ts"`; Vitest plukker bare `tests/**/*.test.ts(x)`, så de to
    testkjøringene aldri tar hverandres filer.
11. **Registrering i E2E-testen går via den ekte UI-flyten** (`/auth/sign-up` → skjema →
    "Registrer deg"), siden e-postbekreftelse er av på dev (`mailer_autoconfirm: true`,
    bekreftet direkte mot dev-prosjektets Auth-innstillinger). Ingen admin-opprettet bruker.
    Databehandlingsvarselet (Story 1.3, dialogen "Om databehandling") åpnes automatisk på
    opplastingssiden for en ny bruker, og testen godtar det med "Jeg forstår" der.
12. **Opprydding etter E2E-testen**: testbrukeren (`e2e-weak-points-<tidsstempel>@aistudybuddy-test.dev`)
    ryddes med admin-klienten i et `afterAll`-steg: først alle Storage-objekter under
    `<user_id>/` i bøtta `documents` (kaskaden fjerner rader, ikke filer), deretter brukeren.
    Kjører mot **dev**, aldri prod (AD-15: "against dev").
13. **Hvert svakt punkt i listen viser verifiseringsmerket** (brukervalg), samme mønster som
    materiallistene (UX-DR4): `VerificationBadge`, og `UnverifiedReason` under elementet når
    spørsmålet er uverifisert.
14. **Én `SourceViewProvider` per dokumentgruppe** (brukervalg), siden provideren tar ett
    dokument. Spørsmålspanelet og kildevisningen er aldri åpne samtidig, og regelen er
    symmetrisk: et klikk på en kildechip lukker spørsmålspanelet først, deretter åpnes
    kildevisningen; et klikk på et svakt punkt mens kildevisningen er åpen lukker kildevisningen
    først, deretter åpnes spørsmålspanelet.
15. **Plassering:** listen står på kurssiden rett under "Last opp"-knappen, over dokumentlisten
    (brukervalg).
16. **PD-2-beviset** er ett punkt i spec-ens Verifisering (kommando, dato, resultat). Ingen
    Playwright HTML-rapport committes (brukervalg).

## Standardvalg

- **Overskrift og tom tilstand:** N > 0 viser "N svake punkter" (N ≥ 2) eller "1 svakt punkt".
  N = 0 viser bare teksten «Ingen svake punkter akkurat nå. Bra jobba!», uten overskrift med
  tall og uten dokumentgrupper.
  *Merknad 2026-11-26: erstattet av Story 5.2 (spec-5-2, beslutning 12/13): ved N = 0 vises den
  deaktiverte knappen «Øv på svake punkter» (`aria-disabled`, beskrevet av teksten via
  `aria-describedby`) med teksten én gang ved siden av; listens egen tomme tekst er fjernet.
  Fortsatt ingen overskrift med tall og ingen dokumentgrupper.*
- **Panelet er skrivebeskyttet** — ingen handling (ingen "svar på nytt", ingen redigering) kan
  gjøres fra det i denne storyen.
- **Feil fra `weak_point_detail` i UI:** en enkel feilmelding i panelet (`role="alert"`) og en
  "Lukk"-knapp, siden dette i praksis ikke bør kunne skje fra den egne listen. `28000` (utløpt
  sesjon) gir samme "logg inn på nytt"-mønster som quizen.
- **E2E-fixture og faste svar** (alle verdier regnet ut mot valideringen i `lib/ai` for 3 sider,
  Detail Level `standard`, Output Language `nb`):
  - **PDF:** `makeTextPdf` fra `tests/helpers/pdf.ts` (ASCII-tekst, én linje per side), filnavn
    `e2e-databaser.pdf`, sendt med `setInputFiles` som buffer. Sidetekstene (hver langt over
    `MIN_PAGE_TEXT_CHARS` = 20 tegn, gjenkjennes som `nb`):
    1. `En primaernokkel identifiserer hver rad i en tabell entydig og kan aldri vaere tom.`
    2. `En fremmednokkel peker til primaernokkelen i en annen tabell og sikrer referanseintegritet.`
    3. `Normalisering reduserer redundans, og en indeks gjor oppslag raskere i databasen.`
  - **summaries** (`pointsRange("standard")` = 3–9 per seksjon): én seksjon
    `{ title: "Databaser", first_page: 1, last_page: 3 }` med 3 punkter, `source_pages` `[1]`,
    `[2]`, `[3]`.
  - **key_concepts** (1–60, høyst to setninger per definisjon): 3 begreper,
    `Primaernokkel` `[1]`, `Fremmednokkel` `[2]`, `Normalisering` `[3]`, hver med én setning.
  - **flashcards** (`flashcardRange(3)` = 5–10): 5 kort med `source_pages` `[1]`, `[2]`, `[3]`,
    `[3]`, `[1]`.
  - **quiz** (`questionRange(3)` = 5–10, flervalgsandel 55–85 %): 5 spørsmål, 4 flervalg og 1
    kortsvar (80 %), unike spørsmålstekster, 4 unike alternativer per flervalg. Kortsvaret
    **må** være med, fordi valideringen krever minst 15 % kortsvar.
    - posisjon 0 (flervalg): `Hva identifiserer en primaernokkel?`, alternativer
      `["Hver rad i en tabell entydig", "En rad i en annen tabell", "Rekkefolgen paa radene",
      "Antall kolonner i tabellen"]`, `correct_option: 0`, `source_pages: [1]`. **Testen svarer
      bevisst feil med alternativ 1, og riktig med alternativ 0 i neste forsøk.**
    - posisjon 1–3 (flervalg): fremmednøkkel `[2]`, normalisering `[3]`, indeks `[3]`.
    - posisjon 4 (kortsvar): `Forklar hva en primaernokkel er.`, `model_answer`
      `En kolonne som identifiserer hver rad entydig og aldri er tom.`, `source_pages: [1]`.
  - En enhetstest kjører alle fire faste svar gjennom de ekte valideringsfunksjonene
    (`validateSummaries`, `validateKeyConcepts`, `validateFlashcards`, `validateQuiz`) med
    `pageCount` 3, slik at E2E aldri feiler på validering.

## Grenser

- **FR-27 (øv på svake punkter-quiz) bygges ikke.** Ingen "Start quiz av svake punkter"-knapp.
  *Merknad 2026-11-26: FR-27 er bygget i Story 5.2 (spec-5-2, beslutning 12/13): «Øv på svake
  punkter» står ved overskriften «N svake punkter».*
- **FR-25 (forsøkshistorikk og svak-punkt-trend) bygges ikke.** Ingen "Svake punkter: X → Y".
- Ingen paginering av listen (samme aksepterte begrensning som andre PostgREST-lesinger i
  prosjektet, E8 fra Story 2.5-reviewen).
- Den falske Anthropic-serveren dekker bare de fire generation-kalltypene. E2E-testen lager sitt
  svake punkt med et bevisst feil svar på flervalget i posisjon 0, og svarer aldri på
  kortsvaret, så feedback-kallet utløses ikke. Kortsvars-feedback er allerede testet med ekte
  Claude i Story 3.3. Testen sjekker at serveren fikk nøyaktig fire generation-kall og ingen
  andre.
- Ingen endring i `weak_points`-viewet, `question_answers`, `question_skips` eller noen
  eksisterende RPC fra 3.2/3.3.
- Ingen Playwright-dekning av andre flyter enn "register → last opp → generer → quiz → svake
  punkter" (Tier 1-kjerneløypen). Ingen E2E-test av kortsvar, repetisjon eller kildevisning.

## I/O-matrise

| # | Inndata/tilstand | Forventet utdata/oppførsel |
|---|---|---|
| 1 | Kurs med 0 svake punkter | Bare teksten «Ingen svake punkter akkurat nå. Bra jobba!»; ingen overskrift med tall, ingen dokumentgrupper. *Merknad 2026-11-26: erstattet av Story 5.2 (beslutning 12/13): teksten én gang, ved siden av den `aria-disabled` knappen «Øv på svake punkter», som den beskriver.* |
| 2 | Kurs med svake punkter i ett dokument | Overskrift "N svake punkter"/"1 svakt punkt"; én gruppe med dokumentets `file_name`; svake punkter nyeste først; hvert med verifiseringsmerke og kildechip |
| 3 | Kurs med svake punkter i to dokumenter | To grupper sortert med `Intl.Collator("nb")` på `file_name`; hver kildechip viser dokumentnavnet før sidetallet |
| 4 | Klikk på et svakt punkt (flervalg) | Panel åpnes med spørsmålstekst, alternativer med riktig alternativ og elevens valg markert, forklaring |
| 5 | Klikk på et svakt punkt (kortsvar) | Panel åpnes med spørsmålstekst, elevens eget svar, tilbakemelding og verdikt — aldri `model_answer` |
| 6 | Klikk på en kildechip mens spørsmålspanelet er åpent | Panelet lukkes, deretter åpnes kildevisningen for riktig dokument og side |
| 7 | Klikk på et svakt punkt mens kildevisningen er åpen | Kildevisningen lukkes, deretter åpnes spørsmålspanelet for det punktet |
| 8 | Et svakt punkt besvares riktig i en senere quiz, siden lastes på nytt | Punktet er borte fra listen, antallet har gått ned med 1 |
| 9 | `weak_point_detail` for et spørsmål brukeren har besvart, men som ikke lenger er et svakt punkt | Brukerens siste svar returneres (ingen feil) |
| 10 | `weak_point_detail` for et spørsmål uten noen `question_answers`-rad for brukeren | `P0002` |
| 11 | Bruker B kaller `weak_point_detail` med bruker A sin `question_id` | `P0002`, samme tekst som rad 10, ingen fasitdata lekker |
| 12 | `weak_point_detail` kalt av `anon` | `42501` (execute er bare tildelt `authenticated`) |
| 13 | `weak_point_detail` uten innlogget bruker i Server Action-en | `28000` → "logg inn på nytt" |
| 14 | Bruker B leser bruker A sine rader fra `weak_points` direkte (PostgREST) | Ingen rader (`security_invoker`) |
| 15 | Bruker B kjører `listWeakPoints`-spørringen (med nøstede `questions(... documents(file_name))`) mot A sitt kurs | Ingen rader; RLS på `questions` og `documents` gjelder gjennom nøstingen |
| 16 | Forsøk på å nøste inn `questions(correct_option)` eller `questions(explanation)` med brukersesjonen | `42501` |
| 17 | E2E: registrering → kurs → "Last opp" → «Om databehandling» godtas → fixture lastet opp ("Klar") → generering (mocket) → "Ta quiz" → alternativ 1 på posisjon 0 ("Feil") → kurssiden | Kurssiden viser "1 svakt punkt" i gruppen `e2e-databaser.pdf` |
| 18 | E2E: nytt forsøk, alternativ 0 på posisjon 0 ("Riktig") → kurssiden | «Ingen svake punkter akkurat nå. Bra jobba!» |
| 19 | E2E: etter testen | Den falske serveren fikk nøyaktig 4 generation-kall (ett per kalltype) og 0 andre; testbrukeren og Storage-filene er slettet |
| 20 | Kildechip med `documentName` satt | "Kilde: <dokumentnavn>, s. N"; uten prop-en uendret "Kilde: s. N" |

</frozen-after-approval>

## Kodekart

- **Migrasjon** (ny fil, tidsstemplet etter `20261119162954`): `weak_point_detail(p_question_id uuid) returns jsonb`,
  `security definer`, `set search_path = ''`, `auth.uid()` internt (ingen `p_user_id`; det
  mønsteret var bare for de tre `service_role`-only RPC-ene i 3.3). Siste svar per spørsmål med
  `order by answered_at desc, attempt_id desc limit 1`, filtrert på `auth.uid()`. Rettigheter:
  `revoke execute on function public.weak_point_detail(uuid) from public, anon, authenticated;`
  og `grant execute on function public.weak_point_detail(uuid) to authenticated;`.
- **`lib/supabase/database.types.ts`** regenereres.
- **`features/weak-points/queries.ts`** (ny): `listWeakPoints` med select-strengen i Beslutning
  3, `jobInfos`-gjenbruk for `jobEnded`, gruppering og sortering (Beslutning 4).
- **`features/weak-points/detail-action.ts`** (ny): Server Action som kaller `weak_point_detail`
  med brukerens egen sesjon, zod-validerer svaret og oversetter feilkoder.
- **`features/weak-points/components/weak-points-list.tsx`** (ny): overskrift/tom tilstand,
  grupper med én `SourceViewProvider` hver, verifiseringsmerke, `UnverifiedReason`, kildechip med
  `documentName`, "åpne"-knapp per punkt.
- **`features/weak-points/components/weak-point-detail-sheet.tsx`** (ny): `Sheet`, henter via
  Server Action ved åpning, lukkes før kildevisningen åpnes.
- **`features/weak-points/index.ts`** (ny): barrel.
- **`features/material/components/source-chip.tsx`** (endret): `documentName?` på `SourceChip`
  og `ItemSourceChip`, oppdatert kommentar.
- **`app/courses/[courseId]/page.tsx`** (endret): `<WeakPointsList>` i `CourseContent`, rett
  under "Last opp", over `DocumentList`.
- **`tests/e2e/fake-anthropic-server.mjs`** (ny, permanent testverktøy, ren Node uten
  avhengigheter): SSE-formatet fra spiken, faste svar per topp-nøkkel, HTTP-feil for alt annet,
  `GET /health` og `GET /__stats` (antall per kalltype).
- **`tests/e2e/fixture.ts`** (ny): sidetekstene og de fire faste svarene som én kilde, brukt av
  både serveren (via eksportert JSON) og enhetstesten.
- **`tests/e2e/core-loop.spec.ts`** (ny): selve Playwright-testen (flyten i I/O 17–19).
- **`playwright.config.ts`** (ny, repo-rot): `testDir: "tests/e2e"`, `testMatch: "*.spec.ts"`,
  `use.channel: "msedge"`, `loadEnvConfig` fra `@next/env`, `webServer` som liste: (1) den
  falske serveren på en fast port med `url` mot `/health`, (2) `next build && next start` på en
  egen fast port med `env` som overstyrer `ANTHROPIC_API_KEY`/`ANTHROPIC_BASE_URL`,
  `reuseExistingServer: false`, romslig `timeout` for bygget.
- **`package.json`** (endret): `"test:e2e": "playwright test"`.
- **`tests/unit/e2e-fixture.test.ts`** (ny): de fire faste svarene gjennom de ekte
  valideringsfunksjonene med `pageCount` 3.
- **`tests/unit/weak-points-*.test.ts(x)`** (nye): gruppering, `Intl.Collator`-sortering,
  overskrift/tom tilstand, panel og kildechip-samspill.
- **`tests/isolation/weak-points.test.ts`** (ny): `weak_point_detail` (siste svar, ikke lenger
  svakt, `P0002` for ubesvart og fremmed, `42501` for `anon`, aldri `model_answer`), og
  `listWeakPoints`-spørringen med nøsting mot en annen brukers kurs, og `42501` for nøstede
  fasitkolonner.

## Oppgaver og akseptanse

1. Migrasjon: `weak_point_detail`, typer regenerert, med rettighets- og feilkode-tester.
2. `features/weak-points`: spørring (eksakt select-streng), gruppering, `Intl.Collator("nb")`-
   sortering, verifiseringsfelter.
3. Kildechip-utvidelse med `documentName` gjennom `ItemSourceChip` og `SourceChip`.
4. Listekomponent på kurssiden (plassering, overskrift, tom tilstand, én provider per gruppe).
5. Spørsmålspanel (Sheet) for begge spørsmålstyper, aldri `model_answer`, lukkes før
   kildevisningen.
6. Isolasjonstester for RPC-en og den nøstede spørringen.
7. Falsk Anthropic-server, fixture og enhetstesten for de faste svarene.
8. `playwright.config.ts` og `package.json`-script.
9. E2E-testen (I/O 17–19), inkludert opprydding av Storage og bruker.
10. Full testsuite (`npm test`) + `npm run test:e2e` + `tsc`/lint/build, alle grønne. PD-2-punktet
    skrives i Verifisering.

## Review Triage Log

Pass 1 (2026-11-24). B = blind hunter, E = edge-case hunter, V = verification gap. 22 funn (B1–B5, E1–E7, V1–V14), ingen tilgangskontroll- eller lekkasjedefekt og ingen vei til ekte Claude-kall. Verdikter på de fire navngitte risikoene: **(A)** alle tre: `weak_point_detail` returnerer aldri `model_answer` (faste jsonb-nøkler), er bundet til `auth.uid()` både for spørsmålet og svaret, og ukjent/fremmed/ubesvart gir samme `P0002`; `detail-action.ts` validerer med `z.guid()`, bruker brukerens klient, stripper ukjente nøkler med zod og mapper bare på SQLSTATE — men bevisene mangler en kildetest av migrasjonen og full feilobjekt-sammenligning (V5, V6). **(B)** begge hunterne leste `node_modules`: Playwright gir `{...process.env, ...webServer.env}`, `@next/env` fyller bare manglende nøkler og `__NEXT_PROCESSED_ENV` arves, så dummynøkkelen og `ANTHROPIC_BASE_URL` vinner alltid; eneste Anthropic-klient har ingen eksplisitt `baseURL`; tracing av, ingen logging av headere/body — men ingen sperre mot prod-Supabase (B1/E1/V3) og ingen kjøretidsbevis for nøkkelen (V2). **(C)** `document_id` er gruppe-, React- og provider-nøkkel; panel↔kildevisning holder i alle rekkefølger; defekt: to gruppers kildevisninger samtidig på desktop (B2/E2); like filnavn og "ikke lenger svakt" mangler tester (V4, V7). **(D)** fokus stort sett riktig, men tre flytt bare smoketestet (V8); `lang=""` på kildeteksten og ingen `lang` på kortsvaret (B4/E4/E7/V9); merket mangler i panelet og den festede kopien (B5); den delte visningen avviker fra DESIGN.md:93 (B3/E3/V10). Brukervalg 2026-11-24: kildevisningen skjuler resten av siden mens den er åpen (som dokumentlisten), og panelet og den festede kopien viser merke og begrunnelse.

Merknader: Verification Gaps linjenumre for `weak-point-detail-sheet.tsx` (413, 436, 447, 455–460, 467) finnes ikke (filen har 225 linjer); de riktige er 157, 180, 191, 199–204 og 211, og brukes under. De to e2e-tidene i V1 (51 s/30,6 s i implementasjonsnotatet og 47,5 s i koordinatorens kjøring) er to separate, ekte kjøringer før patch; Verifisering får bare tallet fra kjøringen etter patchrunden.

| # | Funn | Dom | Bevis | Rute |
|---|------|-----|-------|------|
| B1 = E1 = V3 | E2E har ingen sperre mot prod: peker `.env.local` (eller skallet) mot prod-Supabase, oppretter testen bruker, Storage- og quizrader i prod og bruker prod-hemmeligheten til `listUsers`/`deleteUser`; bryter Beslutning 12 | middels | `playwright.config.ts:22`; `tests/e2e/core-loop.spec.ts:36-41`; `SUPABASE_DEV_PROJECT_REF` finnes i `.env.local` men brukes ikke | rettes i patcherunden (kast feil i `playwright.config.ts` før alt annet hvis vertsnavnet i `NEXT_PUBLIC_SUPABASE_URL` ikke er `${SUPABASE_DEV_PROJECT_REF}.supabase.co`, uten å skrive ut verdier; samme sjekk i testens admin-klient) |
| B2 = E2 | To gruppers kildevisninger kan stå åpne samtidig på desktop; Escape lukker bare den første, fokus hopper til A mens B står åpen | middels | `weak-points-list.tsx:147-171, 220-224`; `source-chip.tsx:97`; `source-view.tsx:185-194, 202`; bare `openDetail` lukker andre visninger (`weak-points-list.tsx:61-69`) | rettes i patcherunden (å åpne en kildevisning lukker først alle andre registrerte; bare én av gangen, i tillegg til panel↔visning-regelen) |
| B3 = E3 ≈ V10 | Den delte kildevisningen på desktop står inne i sin gruppe i `max-w-5xl`-kolonnen, med h1, "Last opp", andre grupper og dokumentlisten rundt seg; DESIGN.md:93 sier full bredde, og `material-shell` skjuler hele siden | lav–middels | `app/courses/[courseId]/page.tsx:58`; `weak-points-list.tsx:146-171`; `source-view.tsx:201-232`; `material-shell.tsx:13-15, 44` | rettes i patcherunden (brukervalg: mens en visning er åpen skjules resten av kurssiden, som i dokumentlisten; én provider per gruppe beholdes, Beslutning 14/15 uendret) |
| B4 = E4 = E7 ≈ V9 | Kildeteksten får `lang=""` fordi `detectedLanguage: null` sendes, selv om dokumentlisten allerede leses; elevens kortsvar har ingen `lang` og arver `nb`; `lang` på AI-tekst er ikke testet | lav (V9: middels) | `weak-points-list.tsx:152-153` → `source-view.tsx:417`; `features/documents/queries.ts:13` (`DOCUMENT_COLUMNS` uten `detected_language`); `weak-point-detail-sheet.tsx:199-204` (kortsvaret), `:157, 180, 191, 211` (AI-tekst med `point.lang`) | rettes i patcherunden (hent `detected_language` i dokumentlistens lesing — select-strengen i Beslutning 3 er uendret — og send den faktiske verdien til kildevisningen; kortsvaret får riktig `lang`, ikke arvet `nb`; jsdom-test med `lang: "en"`) |
| B5 ≈ V10 | Panelet og den festede kopien viser spørsmål og fasit uten verifiseringsmerke og begrunnelse; et uverifisert svar framstår som sikkert, og kopiens kant er bare visuell. V10: den festede regionen mangler `title`/etikett | lav | `weak-point-detail-sheet.tsx:155-223`; `weak-points-list.tsx:147-155, 244-255`; EXPERIENCE.md:79; DESIGN.md:113-118 | rettes i patcherunden (brukervalg: `VerificationBadge` + `UnverifiedReason` i panelet og den festede kopien; `title`/aria-label på den festede regionen) |
| E5 | Dobbeltklikk på "Vis spørsmålet" åpner og lukker panelet med en gang (Radix aktiverer lytteren for klikk utenfor etter `setTimeout(0)`), og fyrer to Server Actions | lav | `weak-points-list.tsx:225-233` | rettes i patcherunden (samme dobbeltklikk-vakt som 3.2 V12/3.3) |
| E6 | Panelets lasting har ingen tidsgrense; et hengende `weak_point_detail`-kall blokkerer Server Action-køen, også kildevisningens signerte URL | lav | `weak-point-detail-sheet.tsx:104-126` | akseptert kjent begrensning (samme som 3.2 E1/V5: Next kjører Server Actions én om gangen per klient; ingen ny risiko i denne storyen, og en ny side-lasting rydder køen) |
| V1 | PD-2-bevis mangler i Verifisering (akseptkriterium 3, Beslutning 16), og to ulike e2e-tider er nevnt | høy (prosess) | spec, Verifisering; Implementasjonsnotater | utsatt til Verifisering (skrives helt til slutt med kommando, dato, resultat og ett bekreftet tall fra kjøringen etter patchen; tidsavviket er avklart over) |
| V2 | Ingen kjøretidsbevis for at appserveren bruker dummynøkkelen: den falske serveren ignorerer `x-api-key`, og en ødelagt overstyring merkes først etter ekte, betalte kall | middels | `tests/security/weak-points-structure.test.ts:197-209` (bare tekstsjekk); `tests/e2e/fake-anthropic-server.mjs:189-229` | rettes i patcherunden (feil `x-api-key` gir 401 og telles som `keyMismatch` i `/__stats`, testen krever `keyMismatch: 0`; `playwright.config.ts` kaster feil hvis `ANTHROPIC_API_KEY` ser ut som en ekte nøkkel) |
| V4 | Identiske filnavn er ikke testet mot databasen eller i UI; beviset fra forhåndssjekken ble slettet | middels | `tests/isolation/weak-points.test.ts:167-168` (bare ulike navn); `tests/unit/weak-points-queries.test.ts:186-210` (bare rene rader) | rettes i patcherunden (et andre `algebra.pdf`-dokument i isolasjonstesten med to adskilte grupper i `document_id`-rekkefølge; jsdom-test med to grupper med samme `file_name`) |
| V5 | Ingen test leser migrasjonen; hvert av de to `user_id = v_uid`-filtrene skjuler at det andre er fjernet, og grants/`search_path` er bare dekket av den slettede forhåndsfilen | middels | `20261123162137_weak_point_detail.sql:42, 50, 24, 84-86` | rettes i patcherunden (ny `tests/security/weak-point-detail-migration.test.ts` med kommentarer fjernet: begge `auth.uid()`-filtrene, `security definer`, `search_path = ''`, revoke/grant, ingen `model_answer`, sorteringen; som 3.3 V2) |
| V6 | "Umulig å skille" er bare sjekket på `message`, og på action-nivå bare for fremmed spørsmål | lav | `tests/isolation/weak-points.test.ts:288-313` | rettes i patcherunden (sammenlign hele `{code, message, details, hint}` og kall `getWeakPointDetail` for ukjent/fremmed/ubesvart/eget) |
| V7 | Panelet for et spørsmål som ikke lenger er svakt punkt er ikke testet i UI (bare `incorrect`/`partly_correct` i jsdom) | middels | `tests/unit/weak-points-list.test.tsx:73-97` | rettes i patcherunden (jsdom: siste svar `correct` viser "Siste svar: Riktig" uten feil) |
| V8 | Tre fokusflytt er bare smoketestet: til "Lukk" ved åpning, til "Side N av M" etter panel → kilde, og etter festet kopi → panel → lukk | middels | `tests/unit/weak-points-list.test.tsx:219` (eneste fokussjekk); `weak-points-list.tsx:90-100` | rettes i patcherunden (jsdom-tester av `document.activeElement` for alle tre) |
| V11 | Visuelle tilstander er ikke testet: oransje kant ved uverifisert, merketekst ved pending/verified, redigeringsmerket, og at ingen FR-27-tekster finnes | lav | `tests/unit/weak-points-list.test.tsx:153-170` (bare tekst) | rettes i patcherunden (jsdom-sjekker på klasse, merketekster, redigeringsmerke og fravær av "Øv på svake punkter"/"→") |
| V12 | Den falske serverens gjenkjenning av forespørsler er bare sjekket mot zod-formen, ikke mot forespørselen `zodOutputFormat` faktisk bygger | lav | `tests/unit/e2e-fixture.test.ts:75-84`; `fake-anthropic-server.mjs:132-137, 214` | rettes i patcherunden (eksporter `answerFor` og test den mot forespørsler bygd med `zodOutputFormat`, `null` for feedback-skjemaet) |
| V13 | Oppryddingen beviser at Storage og bruker er borte, men ikke at radene er det; et avbrutt løp ryddes aldri | lav | `tests/e2e/core-loop.spec.ts:306-319` | rettes i patcherunden (0 rader i `quiz_attempts`/`question_answers` for brukeren etter opprydding; feie gjenglemte `@aistudybuddy-test.dev`-brukere før testen starter) |
| V14 | Artefakt- og hemmelighetshygiene er ikke låst: `trace`/video, `.gitignore`-linjene og konsollutskrifter | lav | `tests/security/weak-points-structure.test.ts:197-209`; `.gitignore` | rettes i patcherunden (strukturtesten låser `trace: "off"`, ingen video, gitignore-linjene og ingen uventet `console.` i E2E-testen) |

Pass 2 (2026-11-24, patchrunde), status per rettet rad:
- **B1 = E1 = V3:** ny `tests/e2e/guards.ts` med `assertDevSupabase` (kaster uten verdier hvis `new URL(NEXT_PUBLIC_SUPABASE_URL).hostname !== ${SUPABASE_DEV_PROJECT_REF}.supabase.co` eller en av dem mangler/er ugyldig), kalt i `playwright.config.ts` som første setning etter `loadEnvConfig` og i `adminClient()` i `core-loop.spec.ts` før `createClient`. Bevis: `tests/unit/e2e-guards.test.ts` (prod-vert, prefiks-/suffiksvert, manglende/tom ref, ugyldig URL; ingen verdi i meldingen) og strukturtesten «B1/E1/V3» (rekkefølge i config, guard før `createClient`, ett `createClient` i specen).
- **B2 = E2:** `SourceViewProvider` har fått `onBeforeOpen`, og `close({ returnFocus: false })`; listen lukker alle andre gruppers visning før en visning åpnes (chip i listen, i panelet og på den festede kopien), én provider per gruppe beholdt. Bevis: jsdom «B2: only one source view at a time» (desktop: én visning, fokus til ny «Side 3 av 5», én Esc lukker; mobil: ett Sheet; panelets chip).
- **B3 = E3 ≈ V10:** ny `features/weak-points/components/course-page-frame.tsx` (`CoursePageFrame`, `HideWhileSourceView`, klientkontekst); provideren melder desktop-åpen via `onDesktopOpenChange` (layout-effekt), listen skjuler overskriften og de andre gruppene og ber rammen skjule tilbakelenken, h1, "Last opp" og dokumentlisten og droppe `max-w-5xl`-kolonnen; mobil uendret; fokus tilbake til chipen. Bevis: jsdom «B3: an open desktop view hides the rest of the Course page» (desktop og mobil) og strukturtesten «B3/B4».
- **B4 = E4 = E7 ≈ V9:** `detected_language` lagt til i `DOCUMENT_COLUMNS`/`DocumentSummary` (select-strengen i Beslutning 3 uendret); kurssiden sender `detectedLanguages` per dokument til gruppenes provider; elevens kortsvar har `lang={point.lang}` (quizens svarfelt har ingen egen `lang`-regel, så Output Language-regelen fra EXPERIENCE.md brukes). Bevis: jsdom «B4/V9» med `lang: "en"` (spørsmål, alternativer, forklaring, kortsvar, tilbakemelding, PDF-regionen og kildeteksten) og strukturtesten «B3/B4».
- **B5 ≈ V10:** felles `PointQuestion`/`PointReason` (`point-question.tsx`) gir `VerificationBadge` og `UnverifiedReason` i listen, panelet og den festede kopien; kurssiden sender kursnavnet som provider-`title`, så den festede regionen navngis som på materialsidene. Bevis: jsdom «B5» (panel uverifisert/verifisert, festet kopi med merke, begrunnelse, oransje kant og region «IBE160»).
- **E5:** ref-vakt `panelOpen` i `openDetail` (samme mønster som 3.2 V12/3.3) og `onPointerDownOutside` som ignorerer trykk utenfor innen `DOUBLE_CLICK_GUARD_MS` (500 ms) etter åpning. Bevis: jsdom «E5» (to klikk i samme act + ett etter render → ett Server Action-kall, panelet blir stående; trykk etter vinduet lukker; mutasjonssjekk: begge vaktene fjernet hver for seg gir rød test).
- **V2:** falsk server svarer 401 og teller `keyMismatch` når `x-api-key` ikke er dummynøkkelen; `core-loop.spec.ts` krever `keyMismatch: 0`; `playwright.config.ts` kaller `assertDummyAnthropicKey({ ...process.env, ...APP_SERVER_ENV }.ANTHROPIC_API_KEY)` (avviser `sk-ant-`). Bevis: `e2e-fixture.test.ts` (`apiKeyMatches`), `e2e-guards.test.ts`, strukturtesten og E2E-kjøringen (`keyMismatch: 0`).
- **V4:** isolasjonstesten har et andre `algebra.pdf` i samme kurs: tre grupper, de to like navnene i `document_id`-rekkefølge med hvert sitt spørsmål; jsdom «V4» med to grupper med samme `file_name` (visningen åpnes i riktig `[data-document-id]`, «Side 4 av 5»).
- **V5:** ny `tests/security/weak-point-detail-migration.test.ts` (kommentarer fjernet): begge `user_id = v_uid`, `security definer`, `search_path = ''`, `auth.uid()`, feilkoder, sortering `answered_at desc, attempt_id desc limit 1`, ingen `model_answer`, revoke `public, anon, authenticated` + én grant til `authenticated`, ingen `service_role`.
- **V6:** isolasjonstesten sammenligner hele `{code, message, details, hint}` for eget ubesvart, fremmed (flervalg og kortsvar) og ukjent id (fra A og B), og kaller `getWeakPointDetail` for ukjent/fremmed/eget ubesvart (identisk `MESSAGE_NOT_FOUND`) og eget besvart (lykkes).
- **V7:** jsdom «V7» (siste svar `correct`: «Siste svar: Riktig», ingen `alert`, riktig og valgt alternativ er det samme).
- **V8:** jsdom «V8» (fokus til «Lukk» ved åpning — nå eksplisitt via `onOpenAutoFocus`; til «Side 2 av 3» etter panel → kilde; til riktig «Vis spørsmålet» etter festet kopi → panel → lukk).
- **V11:** jsdom «V11» («Sjekkes»/«Ikke sjekket» etter `jobEnded`, «Verifisert», «Ikke verifisert», redigeringslinjen, `UNVERIFIED_CARD_BORDER` bare på uverifisert, ingen «Øv på svake punkter» og ingen «→»).
- **V12:** `answerFor` og `apiKeyMatches` eksportert fra den falske serveren, som bare lytter når den kjøres direkte; `e2e-fixture.test.ts` tester forespørsler bygd med `zodOutputFormat` (JSON-rundtur) for alle fire typer og `null` for feedback-skjemaet.
- **V13:** `beforeAll` feier etter dev-sperren brukere med prefikset `e2e-weak-points-` og domenet `@aistudybuddy-test.dev` (Storage først, så brukeren); `afterAll` krever 0 rader i `documents`, `quiz_attempts` og `question_answers` for brukeren. Bevis: E2E-kjøringen og strukturtesten «B1/E1/V3» (prefiksfilteret).
- **V14:** strukturtesten «V14» låser `trace: "off"`, ingen `video`, `/test-results/` og `/playwright-report/` i `.gitignore`, og nøyaktig de to `console.log`-linjene (tider og statistikk) i E2E-testen.

## Implementasjonsnotater

- 2026-11-23, pre-implementasjon: migrasjonen `20261123162137_weak_point_detail.sql` er anvendt på dev og `database.types.ts` regenerert (`tsc` 0). RPC-en returnerer jsonb med camelCase-nøkler som de andre quiz-RPC-ene (`correctOption`, `chosenOption`, `answerText`, `answeredAt`). En midlertidig vitest-fil med to ekte testbrukere og reelle svake punkter (tre dokumenter i samme kurs, to med identisk `file_name`) ga 9/9 grønne: select-strengen i Beslutning 3 returnerer `document_id` og de nøstede feltene (`question`, `source_pages`, verifiseringsfeltene, `generation_job_id`, `documents.file_name`) for svake punkter av begge typer, uten modellsvar; `document_id` holder de to dokumentene med samme navn adskilt, og sorteringen i Beslutning 4 gir `algebra.pdf | algebra.pdf | Økonomi.pdf`; bruker B får 0 rader; nøsting av `correct_option`/`explanation`/`model_answer` gir `42501`. `weak_point_detail`: flervalg med alternativer, riktig alternativ, forklaring og elevens valg; kortsvar med svartekst og tilbakemelding, aldri modellsvaret; et besvart spørsmål som ikke lenger er svakt gir siste svar uten feil; siste svar vinner etter et nytt forsøk; ubesvart eget spørsmål, fremmed spørsmål og ukjent id gir alle `P0002` med samme melding; `anon` og `service_role` (ingen execute) gir `42501`. `28000` nås bare av en `authenticated`-rolle uten `sub` og beholdes som forsvar. Testfilen er slettet; dev har 0 testbrukere, forsøk og svar.
- 2026-11-23, implementasjon (Oppgave 2–10): `features/weak-points` (`queries.ts` med eksakt select-streng som eksportert konstant `WEAK_POINTS_SELECT`, `groupWeakPoints`/`compareGroups` rene og testet; `detail-action.ts`; `messages.ts`; `components/weak-points-list.tsx` og `weak-point-detail-sheet.tsx`; `index.ts`). `jobInfos`, `verificationOf` og typen `JobInfo` er nå eksportert fra `features/generation` (uendret oppførsel). Valg og små avvik: (a) `SourceViewControls` har fått `close()` (og `features/material` eksporterer `useSourceView`), fordi Beslutning 14s symmetriske regel krever at listen kan lukke en gruppes kildevisning utenfra; hver gruppe registrerer sin provider hos listen, og "Vis spørsmålet" lukker alle åpne kildevisninger før panelet åpnes. (b) For at I/O 6 og 7 skal kunne nås i praksis (panelet er en modal `Sheet`, og på `≥ lg` skjuler en åpen kildevisning sin gruppe) har panelet sin egen kildechip (`SourceChip` med `documentName`), og kopien som festes ved siden av siden har en "Vis spørsmålet"-knapp. (c) Select-strengen henter ikke `page_count`/`detected_language`; kurssiden sender `page_count` fra den allerede leste dokumentlisten til listen (for "Side N av M"), mens `detectedLanguage` er `null` (tekstvisningen får `lang=""`). (d) Panelet viser verdikt for siste svar, men ikke `answered_at`. (e) Fixture-mekanisme: `tests/e2e/fixture.ts` er ren, slettbar TypeScript uten imports, og den falske serveren importerer den direkte (`import … from "./fixture.ts"`), siden Node 24 fjerner typene selv — én kilde, ingen generert kopi, ingen loader; Node skriver en ufarlig `MODULE_TYPELESS_PACKAGE_JSON`-advarsel ved oppstart. (f) `.gitignore` har fått Playwrights `test-results/`, `playwright-report/` m.fl. (g) `tests/security/quiz-structure.test.ts` sin regel «weak_points leses ikke» er endret til «leses bare av `features/weak-points/queries.ts`», og en ny `tests/security/weak-points-structure.test.ts` vokter RPC-kallet, fravær av admin-klient/modellsvar, plasseringen på kurssiden og E2E-oppsettet. Resultater: `npm test` 65 filer / 1238 tester grønne (før: 59 / 1179), `npx tsc --noEmit` 0 feil, `npm run lint` 0 funn, `npm run test:e2e` 1/1 grønn mot dev (51 s totalt inkl. bygg; selve testen 30,6 s; falsk server `{"summaries":1,"key_concepts":1,"flashcards":1,"quiz":1,"other":0}`). Etterpå: 0 brukere på `@aistudybuddy-test.dev`, 0 `quiz_attempts`, 0 `question_answers`, ingen Storage-mapper uten eier; ingen server igjen på portene 3100/4011.
- 2026-11-24, patchrunde (alle rader rutet «rettes i patcherunden»; E6 akseptert og V1 til Verifisering er ikke rørt; status per rad under «Pass 2» i Review Triage Log). Ingen migrasjon, frossen blokk og select-strengen i Beslutning 3 uendret. Valg og små avvik: (a) `SourceViewProvider` har fått to valgfrie props, `onBeforeOpen` (B2) og `onDesktopOpenChange` (B3, meldt i en layout-effekt før maling), og `SourceViewControls.close` tar `{ returnFocus: false }`, slik at en visning som lukkes fordi en annen visning eller panelet åpnes ikke stjeler fokus; materialsidene bruker ingen av dem og er uendret. (b) B3 er en liten klientkontekst i `features/weak-points/components/course-page-frame.tsx` (Server Component-siden pakker tilbakelenken, h1 + "Last opp" og dokumentlisten i `HideWhileSourceView`, og hele innholdet i `CoursePageFrame`, som eier `max-w-5xl`-kolonnen og bytter til full bredde mens en visning er åpen); ingen CSS som avhenger av DOM-rekkefølge. Når en annen gruppes visning åpnes, nullstilles listens «åpen gruppe» i samme render, så den nye gruppens «Side N av M» kan ta fokus. (c) B4: `detected_language` ligger nå i `DocumentSummary` (`DOCUMENT_COLUMNS`); eneste andre forbruker, `DocumentList`, er uendret. Quizens svarfelt har ingen egen `lang`, så elevens kortsvar følger Output Language-regelen (`point.lang`). (d) B5: den festede regionen navngis som på materialsidene — provider-`title` er kursnavnet (sidens h1, som skjules mens visningen er åpen). (e) E5: i tillegg til ref-vakten (3.2 V12-mønsteret) trengs en tidsvakt på 500 ms mot «trykk utenfor», fordi det andre klikket i et dobbeltklikk lander på panelets overlegg og ellers lukker panelet; panelet flytter også fokus eksplisitt til «Lukk» (`onOpenAutoFocus`), siden shadcn sin skjulte engelske X ellers står først i DOM-en. (f) V2/B1: dev-sperren og nøkkelsjekken ligger i én hjelper, `tests/e2e/guards.ts` (slettbar TypeScript uten imports, også importert av den falske serveren for dummynøkkelen). (g) V13: feiingen før testen tar bare `e2e-weak-points-…@aistudybuddy-test.dev`, aldri isolasjonstestenes brukere. Resultater: `npx tsc --noEmit` 0 feil, `npm run lint` 0 funn, `npx vitest run tests/unit tests/security` 56 filer / 1057 tester grønne, `npx vitest run tests/isolation/weak-points.test.ts` 13/13 grønne mot dev, `npm run test:e2e` 1/1 grønn mot dev (dev-sperren passerte; Playwright: testen 29.6s, «1 passed (1.1m)» inkl. bygg; falsk server `{"summaries":1,"key_concepts":1,"flashcards":1,"quiz":1,"other":0,"keyMismatch":0}`). Etterpå: 0 brukere på `@aistudybuddy-test.dev`, 0 `quiz_attempts`, 0 `question_answers`, 0 `question_skips`, ingen Storage-mapper uten eier, ingen server på 3100/4011, `test-results/` fjernet.

## Spec Change Log

- 2026-11-23: v1 → v2, etter korrekthetsgjennomgangen av v1 (22 funn). Rettet direkte:
  frossen blokk lukket etter I/O-matrisen med `reason`, frontmatter/H1 som 3.2/3.3 (1);
  kildechipen ligger i `features/material/components/source-chip.tsx` og `documentName` går
  gjennom `ItemSourceChip` (2); `file_name`, ikke `title` (3); `P0002` for både fremmed og
  ubesvart spørsmål, `28000` bare for ikke innlogget (4); siste svar med viewets sortering (5a);
  nøsting gjennom `questions` med eksakt select-streng, bekreftet mot dev (6); `source_pages` i
  listen (7a); utregnet fixture og faste svar for den falske serveren, med enhetstest (10);
  Storage ryddes før brukeren (11); rettighetsmønsteret `revoke … from public, anon,
  authenticated` + `grant … to authenticated` (12); `loadEnvConfig`, alltid overstyrte
  `ANTHROPIC_*`, `reuseExistingServer: false`, ingen logging av env (13); `testDir`/`testMatch`
  (14); `Intl.Collator("nb", { sensitivity: "base" })` i JavaScript (15); kortsvaret i quizen
  styres og besvares aldri (16); `anon` → `42501` (18); varselet godtas på opplastingssiden, og
  kursopprettelsen er med i flyten (19); overskrift og tom tilstand henger sammen (21); nøstet
  kryssbruker-test og `42501` for nøstede fasitkolonner (22). Brukervalg: RPC-en svarer for alle
  besvarte spørsmål (5b); verifiseringsmerket i listen (7b); én provider per dokumentgruppe og
  panelet lukkes før kildevisningen (8); tom tilstand «Ingen svake punkter akkurat nå. Bra
  jobba!» (9); PD-2 som punkt i Verifisering (17); listen over dokumentlisten (20).
- 2026-11-23: v2 → v2.1. `document_id` (viewets egen kolonne) lagt til i select-strengen i Beslutning 3 og brukt som gruppenøkkel i `listWeakPoints`, siden to opplastede filer kan ha samme `file_name`; `file_name` er bare visningstekst og sorteringsnøkkel. Samspillet i Beslutning 14 er gjort symmetrisk (åpen kildevisning lukkes før spørsmålspanelet åpnes), med ny I/O-rad 7; de påfølgende I/O-radene er nummerert om, henvisningene til E2E-radene er oppdatert til I/O 17–19, og I/O 11 viser nå til rad 10.
- 2026-11-23: v2.1 frosset (menneskelig godkjenning), med én triviell justering godkjent samtidig: `document_id` som sekundær sorteringsnøkkel for dokumentgruppene i Beslutning 4, for deterministisk rekkefølge ved identisk `file_name`.
- 2026-11-26: Datert merknad (Story 5.2, spec-5-2 beslutning 12/13), uten å endre originalteksten: Grenser-linjen om FR-27, Standardvalg for den tomme tilstanden og I/O-rad 1 er erstattet av Story 5.2 — «Øv på svake punkter» står ved «N svake punkter», og ved 0 svake punkter vises den deaktiverte knappen med teksten én gang (listens egen tomme tekst er fjernet). `tests/unit/weak-points-list.test.tsx` (tom tilstand og V11/FR-27-sjekken) er oppdatert tilsvarende.

## Verifisering

- **Automatiske tester (2026-11-24, etter patch-runden):** `npm test` (bygg + vitest) 67 filer / 1286 tester grønne (enhet, jsdom, migrasjons-kildetest, strukturskanninger og isolasjonstester mot dev med ekte brukere); `npx tsc --noEmit` 0 feil; `npm run lint` 0 funn; `/courses/[courseId]` bygges som ◐.
- **PD-2 / NFR12 (Beslutning 16):** kommando `npm run test:e2e`, dato 2026-11-24, resultat 1/1 bestått mot dev (Edge via `channel: "msedge"`, dev-sperren passert), 49,8 s totalt inkludert `next build`, 30,3 s for selve testen; falsk Anthropic-server `{"summaries":1,"key_concepts":1,"flashcards":1,"quiz":1,"other":0,"keyMismatch":0}`. Kjernesløyfen registrering → opplasting → generering → quiz → svakt punkt vist → riktig svar → svakt punkt borte; opprydding med 0 testbrukere, forsøk og svar etterpå.
- **Pre-implementasjon på dev (2026-11-23):** 9/9 med to midlertidige testbrukere: select-strengen i Beslutning 3 med ekte svake punkter av begge typer, uten modellsvar; to dokumenter med identisk `file_name` holdt adskilt av `document_id`; sorteringen `algebra.pdf | algebra.pdf | Økonomi.pdf`; bruker B får 0 rader; nøstede fasitkolonner gir `42501`; `weak_point_detail` for flervalg og kortsvar, aldri `model_answer`; siste svar vinner; ubesvart, fremmed og ukjent gir `P0002` med samme melding; `anon` og `service_role` gir `42501`.
- **Nettleser-smoketest etter implementasjon (2026-11-23):** 16/17 i headless Edge på et prod-bygg mot dev (tre dokumenter i samme kurs, flervalg og kortsvar, uverifisert og verifisert); det ene avviket var smoketestens egen regex (linjeskift før sideknappen i kildechipen), ikke appen. Plassering under «Last opp», nb-sortering av gruppene, merke og begrunnelse, kildechip «Kilde: Økonomi.pdf, s. 1», panel for flervalg og kortsvar uten modellsvar, fokus, symmetrisk panel/kildevisning på desktop og mobil, nedgang etter et ekte riktig quizsvar og tom tilstand.
- **Tre-reviewer-runde og patch-runde (2026-11-24):** Blind Hunter, Edge Case Hunter og Verification Gap; 22 funn (B1–B5, E1–E7, V1–V14), alle rettet i patch-runden (Pass 2 i Review Triage Log) unntatt E6 (akseptert kjent begrensning, som 3.2 E1/V5) og V1 (dette Verifisering-punktet).
- **Målrettet nettleser-sjekk etter patch-runden (2026-11-24):** alt grønt (19/23 i første kjøring; de fire røde var feil i smokescriptet, bekreftet med en ekstra kjøring og skjermbilde): `lang="en"`/`"nb"` på spørsmål, elevens kortsvar og kilderegionen, aldri `lang=""`; kildevisningen skjuler resten av kurssiden i full bredde (1400 px, ingen overflyt) og siden kommer tilbake etter Esc; merke og begrunnelse i panelet og den festede kopien; dobbeltklikk-vakten holder panelet åpent; aldri mer enn én kildevisning, på desktop og mobil.
- **Prod (2026-11-24):** `npx supabase db push --dry-run` viste bare `20261123162137_weak_point_detail.sql`, den ekte pushen ga prod 21/21 uten avvik (dev også 21/21); merge `97bd2e8` deployet på Vercel (status success).
- **Live prod-verifisering av bruker (2026-11-24):** listen med riktig antall og gruppering; verifiseringsmerke og begrunnelse både i listen og i panelet, for flervalg og kortsvar; kortsvar-panelet med «Svaret ditt», «Tilbakemelding» og verdikt, aldri modellsvar; kildechip med dokumentnavn; kildevisningen skjuler resten av siden i full bredde; symmetrisk panel/kildevisning-samspill. Antallet svake punkter i kurset «ede» falt korrekt fra 10 til 7 etter at brukeren svarte riktig på tre tidligere feilbesvarte spørsmål i nye quiz-forsøk. Et separat skjermbilde av kortsvarspanelet, fra et annet kurs/en annen quiz, viste «4 svake punkter» — dette bekrefter samme korrekte oppførsel i et uavhengig tilfelle, ikke en videre reduksjon av de 7 punktene over.
