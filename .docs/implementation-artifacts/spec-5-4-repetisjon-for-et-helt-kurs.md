---
spec: spec-5-4-repetisjon-for-et-helt-kurs
stories: ["5.4 Repetisjon for et helt kurs"]
epic: 5
status: done
baseline_commit: '528bc5f'
version: v2
frs: [FR20, FR21]
ads: [AD-11, AD-2, AD-3, AD-10]
ux: [UX-DR3, UX-DR5, UX-DR19]
---

# Spec 5.4 — Repetisjon for et helt kurs

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## 0. Omfang og beslutninger

Story 5.4 (FR20 per kurs, Tier 2) lar studenten gå gjennom alle flashcards i et kurs i én repetisjon, på tvers av dokumentene, med samme merking og gjentakelsesregler som repetisjonen per dokument fra Story 3.1.

**Kilder, ordrett:**
- FR-20: «A User can start a Review Session for a Document or for a whole Course. / A Review Session shows one Flashcard at a time, front first; the back is revealed on request. / The User can end a Review Session at any time; marks made so far are saved.»
- FR-21: «A card marked *didn't know it* reappears within the same Review Session (after no more than 5 other cards) until marked *knew it*. / When a new Review Session starts, cards most recently marked *didn't know it* come first.» Out of Scope: «Scheduling by date, ease factors, SM-2/FSRS-style algorithms».
- `epics.md` Story 5.4: «it works like the per-Document session (Story 3.1), with the same marking and repeat rules, across all the Course's cards (FR20, FR21) / And each card's SourceChip shows the Document name before the page (UX-DR5)».

**Fakta fra undersøkelsen (2026-11-30), styrende for designet:**
- **`features/review/queue.ts`** er ren og vet ingenting om dokumenter. `initialQueue(cardIds, marks)` setter kort med `did_not_know` først (nyeste `marked_at` først, likhet i rekkefølgen fra `cardIds`) og resten i rekkefølgen fra `cardIds`. `afterMissed` setter kortet inn på `min(5, gjenværende)`, og `afterKnew` tar det ut av økten.
- **`markFlashcard(flashcardId, mark)`** (`mark-actions.ts`) er én upsert per klikk med brukerens sesjon (`onConflict: "flashcard_id"`). 23503/42501 → `MESSAGE_CARD_NOT_FOUND`, med «Last siden på nytt».
- **`listFlashcardMarks`** leser merkene med ett ubegrenset `.in("flashcard_id", …)`.
- **`listFlashcards(client, documentId)`** (`features/generation`) leser ett dokument i `position`-rekkefølge. Verifisering og språk hentes via `jobInfos`, som deler opp i biter på `IDS_PER_REQUEST = 100`.
- **`ReviewSession`** (`review-session.tsx`) er bundet til ett dokument:
  - `documentId` gir målet for «Avslutt repetisjon» (`/documents/{id}/flashcards`);
  - «Kort N» er nummeret i dokumentet;
  - `ItemSourceChip` vises uten `documentName`, under én `SourceViewProvider` for hele siden;
  - et tomt kort-sett viser `emptyText`, og en tom kø viser «Du har gått gjennom alle kortene denne runden.».
  - Det finnes ingen «Tilbake»-lenke i repetisjonen: det er «Avslutt repetisjon» som navigerer.
- **`flashcard_marks`** (dev) har:
  - `flashcard_id` unik;
  - fremmednøkkel `(flashcard_id, user_id) → flashcards(id, user_id)` med cascade;
  - RLS `flashcard_marks_owner_all` (`user_id = auth.uid()`);
  - `marked_at` satt av triggeren `flashcard_marks_set_marked_at`.
  - Ingenting binder merket til dokument eller kurs.
- **`flashcards`** har ikke `course_id`. Den er bundet til dokumentet med `(document_id, user_id) → documents` (cascade), og `position` er unik per dokument. Et dokument har høyst 60 kort (`lib/ai/flashcards.ts`, `clamp(…, 5, 60)`).
- **Kurssiden** (`app/courses/[courseId]/page.tsx`) viser i dag: h1 kursnavn og «Last opp» i én `HideWhileSourceView`, så svake punkter, «Tidligere quizer» og dokumentlisten.
  - `listDocuments` sorterer `created_at desc` og gir `id, file_name, page_count, detected_language` (nok for `sourceDocumentOf`).
  - Siden leser ingen flashcards i dag.
- **Fra Story 5.2:**
  - `CourseQuizFrame` (privat i `quiz-session.tsx`) har h1 + kursnavn, med én `SourceViewProvider` per vist elements dokument (`key={document.id}`).
  - `ItemSourceChip` tar allerede `documentName` («Kilde: navn, s. N»).
  - `readAllPages`/`PAGE_SIZE` ligger i `features/quiz/queries.ts`.

**Arkitekturbeslutninger tatt av brukeren (2026-11-30):**

1. **Rute `/courses/[courseId]/repetisjon`**, med samme mønster som kursquizen fra 5.2: egen side, innholdskomponent og laster, samme `AppHeader`-ramme.
2. **Rekkefølge:** kortene grupperes per dokument i dokumentlistens rekkefølge (`listDocuments`, `created_at desc`), og i dokumentets egen `position`-rekkefølge innad. Sist bommede kort (`did_not_know`, nyeste `marked_at`) legges uansett dokument foran resten, etter den eksisterende `initialQueue`-regelen. Regelen endres ikke; den får bare en lengre inndata-liste på tvers av dokumenter.
3. **«Start repetisjon» for hele kurset** står på en egen linje øverst på kurssiden, rett under «Last opp».
4. **Tomt kurs** (0 flashcards i hele kurset): ingen knapp, som Story 3.1s Standardvalg «Tomt dokument».
5. **Merkene er felles for dokument- og kursrepetisjon. Det er en bevisst beslutning, ikke en bieffekt.** `flashcard_marks` har ett merke per kort (`flashcard_id` unik), uansett hvilken økt det ble satt i. Et merke satt i kursrepetisjonen styrer derfor rekkefølgen i neste dokumentrepetisjon, og omvendt. Det følger AC-en («the same marking and repeat rules»). Ingen migrasjon, ingen ny datamodell.
6. **Ingen øyeblikksbilde-tabell.** Køen bygges i klienten ved øktstart, som i 3.1. `queue.ts` gjenbrukes helt uendret.
7. **Et dokument slettet eller flashcards regenerert midt i en kursøkt:** dagens 3.1-oppførsel gjelder uendret (23503/42501 → `MESSAGE_CARD_NOT_FOUND` → «Last siden på nytt»). Ingen sjekk på tvers av tabeller, ingen ny feilhåndtering (del 6).
8. **Hvilke dokumenter er med:** alle dokumenter i kurset med minst ett flashcard, uavhengig av dokumentets status (f.eks. en regenerering som pågår). Dokumenter med 0 kort hoppes stille over.
9. **«Kort N» er kortets plass i kursets rekkefølge** (beslutning 2), ikke i dokumentet. «X av Y kort igjen», der Y er antall kort i hele kurset.
10. **Overskrift:** h1 «Repetisjon» med kursnavnet under, etter `CourseQuizFrame`-mønsteret fra 5.2.
11. **Kildevisning:** `SourceViewProvider` bygges på nytt per kortets dokument (`key={document.id}`), som `CourseQuizFrame`. `ItemSourceChip` vises med `documentName` («Kilde: <dokumentnavn>, s. N», UX-DR5).
12. **Lesing for store kurs i biter, så ingenting kuttes stille** ved `max_rows = 1000` eller ved for lange URL-er. Det gjelder både den nye kurslesingen av kort og den eksisterende `listFlashcardMarks`, som rettes på samme sted siden den deles med dokumentrepetisjonen.
13. **`ReviewSession` utvides med et valgfritt kursmodus**, som `QuizSession` i 5.2. Den skal ikke dupliseres.
14. **Ingen øvre grense** på antall kort i en kursøkt («across all the Course's cards»). Lesingen må tåle store kurs (beslutning 12).
15. **Ingen ny tidsgrensehåndtering** utover det 3.1 har: 20 s tidsgrense på lagring, og «Avslutt repetisjon» er alltid synlig og venter på pågående lagring.

**Tekniske presiseringer (v2, fra korrekthetsgjennomgangen):**

16. **Kursmodus i `ReviewSession`:** et valgfritt `course`-objekt (kurs-id og navn), og et dokument per kort.
    - «Avslutt repetisjon» har samme tekst og samme oppførsel (venter på pågående lagring), men navigerer til `/courses/{courseId}` i stedet for `/documents/{id}/flashcards`. Det finnes ingen «Tilbake til flashcards»-tekst å bytte ut; knappen *er* veien ut.
    - I kursmodus tegner økten sin egen ramme med h1, kursnavn og `SourceViewProvider` per kortets dokument. Dokumentmodus er uendret: siden pakker økten i én provider med tittelen «Repetisjon».
17. **Kortlesing for kurset:** `listCourseFlashcards(client, documents)` i `features/generation`.
    - Den leser `flashcards` for dokument-id-ene i biter på `IDS_PER_REQUEST` (URL-lengde).
    - Hver bit leses side for side til en tom side, med stabil sortering `document_id, position, id`: en bit på 100 dokumenter kan ha opptil 6000 kort, over `max_rows`.
    - Resultatet ordnes etter dokumentlistens rekkefølge og `position`.
    - Verifisering og språk hentes som i `listFlashcards` (`jobInfos`). Hvert kort bærer sitt dokuments id.
    - `readAllPages`/`PAGE_SIZE` flyttes fra `features/quiz/queries.ts` til en delt modul (f.eks. `lib/supabase/read-all-pages.ts`) med uendret oppførsel, og `features/quiz` importerer den derfra.
18. **`listFlashcardMarks` deles i biter på `IDS_PER_REQUEST`.** Hver bit gir høyst 100 rader (ett merke per kort), så ingen sideinndeling trengs. Oppførselen er ellers uendret for dokumentrepetisjonen.
19. **Startknappen på kurssiden trenger et kortantall.** Kurssiden leser i dag ingen flashcards.
    - Et nytt tellekall på `flashcards` for kursets dokumenter (`count: "exact"`, `head: true`, brukerens sesjon) legges i samme `Promise.all`. Formen, f.eks. `documents!inner(course_id)` med filter på kurs-id eller summering over biter av dokument-id-er, verifiseres i forhåndssjekken.
    - Feiler tellingen, logges den, og knappen vises ikke. Siden feiler ikke, etter samme prinsipp som 5.3s «Tidligere quizer» (review B4 = E3).
    - Knappen er en lenke (`StartReviewLink`-mønsteret), ikke en Server Action.
20. **Rute med 0 kort:** ruten kan nås med 0 kort, via en direkte URL eller fordi kortene ble slettet etter at kurssiden ble lastet. Den viser da `ReviewSession`s tomtilstand med `EMPTY_FLASHCARDS` («Ingen flashcards ennå.») og «Avslutt repetisjon» til kurssiden. Det er samme tekst som dokumentrepetisjonen; ingen ny tekst.
21. **Tilgang på ruten:** innloggingssjekk (`getClaims` → `/auth/login`) og kurssjekk (`getCourse` → `notFound()` for ukjent, fremmed og misdannet id), som `loadCourseQuiz`. Alle lesinger går med brukerens sesjon (RLS); admin-klienten brukes ikke.

## 1. Datamodell / migrasjon

Ingen endring (beslutning 5, 6).

## 2. RPC-design

Ingen nye eller endrede RPC-er. Merkene skrives fortsatt bare av `markFlashcard` (AD-11).

## 3. Server Actions og komponenter

- `features/generation/queries.ts`: `listCourseFlashcards` (beslutning 17); ny eller gjenbrukt telling for kurssiden (beslutning 19).
- `lib/…`: `readAllPages`/`PAGE_SIZE` flyttet, uendret oppførsel (beslutning 17).
- `features/review/queries.ts`: `listFlashcardMarks` i biter (beslutning 18).
- `features/review`:
  - ny `loadCourseReview(client, courseId)` (innlogging, kurs, dokumenter, kort, merker; beslutning 21);
  - `ReviewSession` med kursmodus (beslutning 13, 16);
  - `StartCourseReviewLink`, eller `StartReviewLink` utvidet med kursmål (beslutning 3, 4).
- `app/courses/[courseId]/repetisjon/page.tsx` og innholdskomponenten (beslutning 1).
- `app/courses/[courseId]/page.tsx`: tellingen og knappen rett under «Last opp», i samme `HideWhileSourceView` (beslutning 3, 19).
- `markFlashcard` og `queue.ts`: ingen endring.

## 4. Frosne akseptansekriterier

**Gitt** et kurs med flashcards i flere dokumenter
**Når** studenten trykker «Start repetisjon» på kurssiden
**Så** åpnes `/courses/[courseId]/repetisjon` med h1 «Repetisjon» og kursnavnet under, ett kort om gangen, forsiden først og baksiden på forespørsel, med verifiseringsmerke på begge sider (FR20, UX-DR3, beslutning 1, 10)

**Gitt** en kursøkt
**Når** den starter
**Så** kommer kortene sist merket «Kunne den ikke» først (nyeste først, uansett dokument), deretter resten gruppert per dokument i dokumentlistens rekkefølge og i `position`-rekkefølge innad (FR21, beslutning 2)

**Gitt** et vist kort
**Når** studenten merker det «Kunne den» eller «Kunne den ikke»
**Så** lagres merket i `flashcard_marks` med samme regler som i 3.1: «Kunne den ikke» kommer tilbake etter høyst 5 andre kort til det merkes «Kunne den» (FR21, beslutning 6)
**Og** merket er det samme som dokumentrepetisjonen bruker (beslutning 5)

**Gitt** et kort i en kursøkt
**Når** det vises
**Så** viser kildechipen dokumentnavnet før siden («Kilde: <dokumentnavn>, s. N»), og kildevisningen åpner kortets eget dokument (UX-DR5, beslutning 11)
**Og** overskriften er «Kort N» etter kursets rekkefølge, og fremdriften er «X av Y kort igjen» med Y = alle kortene i kurset (beslutning 9)

**Gitt** en kursøkt som pågår
**Når** studenten trykker «Avslutt repetisjon»
**Så** lagres merkene som er gjort så langt, og studenten kommer til kurssiden (FR20, beslutning 15, 16)

**Gitt** et kurs uten flashcards i noen dokumenter
**Når** kurssiden vises
**Så** vises ingen «Start repetisjon» (beslutning 4)

**Gitt** et kurs der et dokument har 0 kort
**Når** kursøkten starter
**Så** er dokumentet ikke med, og det står ingen egen melding om det (beslutning 8)

**Gitt** en annen students kurs, eller en ukjent eller misdannet kurs-id
**Når** ruten åpnes
**Så** vises «Fant ikke siden» (`notFound()`), og ingen av den andre studentens kort eller merker leses (RLS, beslutning 21)

**Gitt** dokumentrepetisjonen fra Story 3.1
**Når** studenten bruker den
**Så** oppfører den seg som før (samme rute, samme tekster, samme kø), bortsett fra at merkelesingen nå skjer i biter (beslutning 18)

## 5. Standardvalg (UI-tekst)

- Knapp på kurssiden: «Start repetisjon» (samme tekst som per dokument, `REVIEW_TEXT.start`).
- Overskrift: «Repetisjon» (h1), med kursnavnet under.
- Kildechip: «Kilde: <dokumentnavn>, s. N» (eksisterende `chipLabel`).
- Øvrige tekster uendret fra 3.1: «Vis baksiden», «Kunne den», «Kunne den ikke», «Avslutt repetisjon», «Kort N», «X av Y kort igjen», «Du har gått gjennom alle kortene denne runden.», «Ingen flashcards ennå.».
- Kildevisningens tittel: «Repetisjon» (som i 3.1).

</frozen-after-approval>

## 6. Grenser og kjente begrensninger

- **Sletting eller regenerering midt i en kursøkt** (beslutning 7): kort som forsvinner, gir «Fant ikke kortet. Det kan ha blitt erstattet av nye flashcards.» med «Last siden på nytt» når de merkes, som i 3.1. Nå kan det skje for ethvert dokument i kurset, ikke bare ett. En omlasting bygger køen på nytt fra databasen. Akseptert.
- **Merkene er globale per kort** (beslutning 5): to samtidige økter (kurs og dokument i hver sin fane) skriver til samme rad; siste skriving vinner, som i dag.
- **Ingen øvre grense** (beslutning 14): et svært stort kurs gir en lang økt og flere lesekall ved start. Lesingen kutter ingenting (beslutning 17, 18), men starttiden vokser med antall dokumenter og kort.
- **Dokumentrekkefølgen** følger `listDocuments` (`created_at desc`) uten annen nøkkel. To dokumenter med identisk `created_at` kan i prinsippet bytte plass mellom to økter. Praktisk uoppnåelig, og ingen endring av `listDocuments`.
- **Startknappen og ruten kan være ute av takt:** kurssiden teller kortene når den lastes. Blir alle kort slettet etterpå, viser ruten tomtilstanden (beslutning 20).
- **Rediger** er utenfor omfang i repetisjonen, som i 3.1.
- **Dokumentlisten leses uten sideinndeling** (review B4 = V8): `listDocuments` er én forespørsel, så et kurs med over 1000 dokumenter (`max_rows`) kan stille miste dokumenter og kortene deres i kursrepetisjonen, og knappens antall (en head count over alle kursets kort) kan da være høyere enn det ruten viser. Praktisk uoppnåelig; bare dokumentert, ingen kodeendring.

## 7. Implementasjonsoppgaver (foreløpig)

1. Forhåndssjekk mot dev med midlertidige brukere fra admin-API-et, slettet til slutt:
   - kurslesingen av kort (rekkefølge, sideinndeling over `PAGE_SIZE` med lav `limit` i testen, dokumenter uten kort hoppet over, verifisering og språk);
   - tellingen for kurssiden (form og RLS);
   - merkelesingen i biter;
   - at en annen student ingenting ser.
2. `readAllPages` flyttet; `listCourseFlashcards`; tellingen; `listFlashcardMarks` i biter.
3. `loadCourseReview`; `ReviewSession` kursmodus; ruten; knappen på kurssiden.
4. Tester, se scenariomatrisen.
5. Nettlesersjekk og tre-reviewer-runde.

**Scenariomatrise:**

| # | Scenario | Forventet | Testnivå |
|---|----------|-----------|----------|
| 1 | Kurs med kort i 2+ dokumenter, ingen merker | Kø: dokument for dokument i `created_at desc`, `position` innad; «Kort 1» er første kort i nyeste dokument | enhet (rekkefølge), isolasjon (lesing) |
| 2 | Kort bommet i flere dokumenter | De bommede først, nyeste `marked_at` først på tvers av dokumentene; resten i kursrekkefølge | enhet (`initialQueue` med kursliste), isolasjon |
| 3 | «Kunne den ikke» i kursøkt | Kommer tilbake etter høyst 5 andre kort, også når neste kort er fra et annet dokument | enhet (uendret `queue.ts`), jsdom |
| 4 | Merke i kursøkt, så dokumentøkt | Dokumentøkten ser merket (felles rad) | isolasjon |
| 5 | Kildechip og kildevisning | «Kilde: <dokumentnavn>, s. N»; kildevisningen åpner kortets dokument, og provideren bygges på nytt ved dokumentskifte | jsdom |
| 6 | Fremdrift og overskrift | «Kort N» i kursrekkefølge, «X av Y kort igjen» med Y = alle kort | jsdom |
| 7 | «Avslutt repetisjon» midt i en lagring | Venter på lagringen, navigerer til `/courses/{id}` | jsdom |
| 8 | Kurs uten kort | Ingen «Start repetisjon» på kurssiden | jsdom/struktur |
| 9 | Dokument med 0 kort | Hoppet over stille | enhet, isolasjon |
| 10 | Tellingen feiler | Logget, ingen knapp, siden vises | enhet |
| 11 | Ruten med 0 kort (direkte URL) | «Ingen flashcards ennå.», «Avslutt repetisjon» til kurssiden | jsdom |
| 12 | Annen students kurs, ukjent eller misdannet id | `notFound()`; ingen lesing av den andres data | isolasjon, enhet |
| 13 | Kort slettet eller regenerert midt i økten | `MESSAGE_CARD_NOT_FOUND`, «Last siden på nytt» | eksisterende 3.1-tester (uendret flyt) |
| 14 | Stort kurs (over `PAGE_SIZE` kort, over `IDS_PER_REQUEST` id-er) | Alt lest, ingenting kuttet; flere kall | enhet (falsk klient), struktur |
| 15 | Dokumentrepetisjonen | Uendret oppførsel; merkene leses i biter | eksisterende 3.1-tester + enhet for oppdelingen |
| 16 | Lesinger bare med brukerens sesjon | Ingen admin-klient i lesingene eller lasteren | struktur |

## 8. Spec Change Log

- 2026-11-30: v1 skrevet etter undersøkelsen av FR-20/FR-21, Story 5.4, Story 3.1 (`features/review`), `flashcard_marks` og kursrutene fra 5.2, med brukerens beslutning 1–15.
- 2026-11-30: v1 → v2 (egen korrekthetsgjennomgang, ingen nye produktvalg):
  - (a) Beslutning 13s «"Tilbake til kurset" i stedet for "Tilbake til flashcards"» bygger på en tekst som ikke finnes. Repetisjonen har ingen tilbake-lenke; «Avslutt repetisjon» er veien ut. Presisert i beslutning 16: samme tekst og oppførsel, men målet er kurssiden.
  - (b) Kurssiden leser ingen flashcards i dag, så beslutning 4 krever en ny telling. Beslutning 19 gir den, med samme myke feil som 5.3s historikk.
  - (c) Beslutning 12s biter på 100 dokument-id-er kan likevel gi opptil 6000 kort per kall, over `max_rows`. Beslutning 17 legger sideinndeling med stabil sortering innenfor hver bit. `readAllPages` ligger i `features/quiz` og flyttes til en delt modul i stedet for å importeres på tvers av features.
  - (d) Merkelesingen trenger bare oppdeling, ikke sideinndeling (høyst ett merke per kort; beslutning 18).
  - (e) Ruten kan nås med 0 kort. Tomtilstanden og veien ut er presisert (beslutning 20).
  - (f) Tilgangssjekken på ruten er presisert (beslutning 21).
  - (g) `listDocuments` sorterer uten annen nøkkel; ført i del 6.
  - (h) Konsekvensen av felles merker ved to samtidige økter er ført i del 6.
- 2026-11-30: v2 godkjent og frosset (menneskelig godkjenning). Del 0–5 ligger i `<frozen-after-approval>`-blokken; `status: frozen`, `baseline_commit: '528bc5f'`. Del 4 heter nå «Frosne akseptansekriterier». Del 6–8 er arbeidsdeler.

## Implementasjonsnotater

- 2026-11-30, forhåndssjekk før implementasjonen (oppgave 1), mot dev, 12/12.
  - **Oppsett:** to midlertidige brukere fra admin-API-et, slettet til slutt (etterpå 0 testkurs og 0 testbrukere).
    - Student A: kurs med fire dokumenter (`created_at` d1 eldst … d4 nyest; 40, 0, 45 og 35 kort, satt inn i omvendt `position`-rekkefølge), et annet kurs med 5 kort og et tomt kurs.
    - Student B: eget kurs med 7 kort.
    - Alle lesinger med studentens sesjon (RLS); admin-klienten bare til å lage og rydde testdata. Køen bygget med den ekte `initialQueue` fra `features/review/queue.ts`.
  - **Kurslesing (beslutning 2, 8, 17):** dokumentlisten d4, d3, d2, d1. Lesingen ga 120 kort, gruppert d4 → d3 → d1 og `position` innad; d2 (0 kort) hoppet stille over.
    - Med kunstig lave verdier (2 dokument-id-er per bit, sidestørrelse 7) ble hver bit lest side for side til en tom side: 20 kall, nøyaktig som beregnet, 120 unike kort, ingen duplikater.
    - Samme resultat med de reelle verdiene (100/1000).
    - Sorteringen `document_id, position, id` gir stabil sideinndeling; rekkefølgen etter dokumentlisten settes etterpå.
  - **Telling for kurssiden (beslutning 19):** `flashcards.select("id, documents!inner(course_id)", { count: "exact", head: true }).eq("documents.course_id", …)` ga 120 for kurset, 5 for det andre kurset og 0 for et tomt kurs. Under RLS fikk B 0 for As kurs og 7 for sitt eget. Formen er verifisert.
  - **Merker i biter (beslutning 18):** 120 kort-id-er og 105 merker ga 2 kall (100 + 20) og alle 105 merker tilbake.
  - **Isolasjon (beslutning 21):** B ser ikke As kurs (`notFound()`-grunnlag), og ser 0 dokumenter, 0 kort og 0 merker. B kan ikke merke As kort (upsert → `42501`).
  - **Delte merker (beslutning 5):**
    - Et `did_not_know` satt som i dokumentøkten (samme upsert som `markFlashcard`) på kort 11 i d1 gjorde det til det første kortet i kursets kø.
    - Merker satt som i kursøkten (et d3-kort `did_not_know`, d1-kortet `knew`) styrte dokumentøktene: d1 i vanlig rekkefølge, d3 starter med det bommede kortet.
    - Kursøkten etterpå startet med d3-kortet, med d1-kortet tilbake på sin plass.
  - **Funnet underveis:** studenter har ingen `delete`-rett på `flashcard_marks` (`42501`), i tråd med at bare `markFlashcard` skriver (upsert). Testoppsettet ryddet merkene med admin-klienten.
  - **Ikke sjekket her:** at ingen ny kodevei bruker admin-klienten. Koden finnes ikke ennå, så dette dekkes av strukturtesten i implementasjonen (scenariomatrisen rad 16).
- 2026-11-30, implementasjon (oppgave 2–4): Bygget uten migrasjon, uten ny eller endret RPC og uten skjemaendring (beslutning 5, 6); `features/review/queue.ts` og `features/review/mark-actions.ts` er uendret (`git diff` tom). **Delt sideinndeling (beslutning 17):** `readAllPages`/`PAGE_SIZE` flyttet uendret til `lib/supabase/read-all-pages.ts`; `features/quiz/queries.ts` importerer derfra og re-eksporterer begge, så eksisterende importer og tester virker. **Kortlesing (beslutning 2, 8, 12, 14, 17):** `features/generation/queries.ts` — `listCourseFlashcards(client, documents)` leser dokument-id-ene i biter på `IDS_PER_REQUEST`, hver bit med `readAllPages` til en tom side, med `select(COURSE_FLASHCARDS_SELECT)` (kolonnene fra `listFlashcards` pluss `document_id`), `.in("document_id", chunk).order("document_id").order("position").order("id").range(from, to)`; deretter sortert etter dokumentlistens rekkefølge og `position`; verifisering og språk via `jobInfos`; hvert kort (`CourseFlashcardView`) bærer `documentId`. **Telling (beslutning 4, 19):** `countCourseFlashcardsOrZero(client, courseId)` med den verifiserte formen `select("id, documents!inner(course_id)", { count: "exact", head: true }).eq("documents.course_id", courseId)`; feil (svar med `error` eller kast) logges som `course_flashcard_count_failed` med kurs-id og eventuell kode og gir 0. Begge eksportert fra `features/generation/index.ts`, sammen med `IDS_PER_REQUEST`. **Merker i biter (beslutning 18):** `features/review/queries.ts` — `listFlashcardMarks` gjør ett `.in("flashcard_id", …)` per `IDS_PER_REQUEST` id-er, uten sideinndeling; en dokumentøkt (høyst 60 kort) er fortsatt ett kall. **Laster (beslutning 21):** `features/review/load-course-review.ts` — `loadCourseReview(client, courseId)`: `getClaims` → `/auth/login`, `getCourse` → `notFound()`, så `listDocuments` → `listCourseFlashcards` → `listFlashcardMarks`; returnerer kurset, dokumentene og kortene med dokument-id; ingen `try`, bare brukerens klient. **Kursmodus (beslutning 9–11, 13, 15, 16):** `features/review/review-session.tsx` — `ReviewSession` tar enten `documentId` eller et valgfritt `course` (`{ id, name }`) og kort av typen `ReviewCard` (`FlashcardView` med valgfritt `document: SourceDocument`). I kursmodus tegner den `CourseReviewFrame` (h1 «Repetisjon», kursnavnet under, `SourceViewProvider key={document.id}` med tittelen «Repetisjon» for det viste kortets dokument; uten kort vist bare kolonnen), chipen får `documentName`, og «Avslutt repetisjon» (samme tekst, venter fortsatt på pågående lagring) går til `/courses/{id}`. «Kort N» og Y i «X av Y kort igjen» følger allerede `cards`, altså kursrekkefølgen og alle kursets kort. Dokumentmodus er uendret (samme tre, ingen ramme, ingen egen provider; chipen får `documentName={undefined}`). **Rute (beslutning 1, 20):** `app/courses/[courseId]/repetisjon/page.tsx` (AppHeader + `Suspense` med «Laster …») og `review-content.tsx` (`CourseReviewContent`: `createClient()` → `loadCourseReview`, hvert kort får sitt dokument via `sourceDocumentOf`, `ReviewSession` i kursmodus med `EMPTY_FLASHCARDS`). **Kurssiden (beslutning 3, 4, 19):** `app/courses/[courseId]/page.tsx` — `countCourseFlashcardsOrZero(supabase, course.id)` i samme `Promise.all`, og `<StartCourseReviewLink courseId={course.id} cardCount={courseCardCount} />` rett under «Last opp» i samme `HideWhileSourceView`; `features/review/start-review-link.tsx` har fått `StartCourseReviewLink`/`courseReviewHref` (lenke, ingenting ved 0). **Tester:** `tests/unit/course-review-reads.test.ts` (17: biter og sider til tom side også med `max_rows` under `PAGE_SIZE` og over 100 dokumenter, rekkefølge, hoppet dokument, telling med form/feil/kast, merker i biter 100/100/50 og ett kall for en dokumentøkt, `loadCourseReview` med vakt og lesinger, re-eksporten); `tests/unit/course-review-session.test.tsx` (14, jsdom: ramme, «Kort N»/fremdrift i kursrekkefølge, bommet kort tilbake etter 5 på tvers av dokumenter, chip med dokumentnavn og kildevisning for riktig dokument, provider bygd på nytt bare ved dokumentskifte og live-regionen aldri remontert, «Avslutt repetisjon» med og uten pågående lagring, rutens innhold og tomtilstand, knappen med kort / uten kort / feilet telling, dokumentmodus); `tests/security/course-review-structure.test.ts` (12: ingen admin-klient i de nye lesingene, lasteren, økten, ruten og kurssiden, klienten som parameter, de verifiserte formene, vaktrekkefølgen, `Suspense` og ingen caching, `key={document.id}`, knappens plass); `tests/isolation/course-review.test.ts` (10, mot dev, kjørt én gang: 10/10, oppsett som i forhåndssjekken med brukere fra admin-API-et, slettet til slutt). Eksisterende tester endret minimalt: `tests/security/weak-points-quiz-structure.test.ts` sjekker `PAGE_SIZE` i den nye modulen og importen i `features/quiz/queries.ts`; `tests/security/weak-points-structure.test.ts` tillater `<StartCourseReviewLink … />` mellom «Last opp» og slutten av `HideWhileSourceView`. Resultater: `tsc` rent, `lint` rent, `vitest run tests/unit tests/security` 76 filer / 1533 tester grønne. **Avvik:** (1) Live-regionen ligger i kursmodus utenfor den nøklede provideren (søsken til rammen), slik at et dokumentskifte ikke remonterer den; `CourseQuizFrame` har ikke dette, men dokumentmodusens krav («regionen remonteres ikke») ville ellers brytes ved hvert dokumentskifte. (2) Tellingen er én funksjon som aldri kaster (`countCourseFlashcardsOrZero`), ikke en kastende lesing pluss en myk innpakning som i 5.3. (3) Kortlesingen navngir `document_id` i tillegg til kolonnene fra `listFlashcards`, siden hvert kort skal bære sitt dokument. (4) Kurssidens knapp er testet i jsdom via `StartCourseReviewLink` sammen med en feilet `countCourseFlashcardsOrZero`, og plasseringen/koblingen i `page.tsx` via strukturtesten; selve `CourseContent` (en ikke-eksportert async serverkomponent) rendres ikke i jsdom. (5) Rettet i patch-runden (review B3 = E2 = V3): et kort uten dokument i listen kan ikke oppstå etter konstruksjonen, fordi kortene leses med `.in("document_id", …)` fra nøyaktig den samme dokumentlisten som bygger oppslaget; begrunnelsen med et kappløp var feil, og erstatningsdokumentet er fjernet. Nettlesersjekk og reviewer-runde (oppgave 5) gjenstår.
- 2026-11-30, patch-runde etter review pass 1 (de godkjente punktene; ingen migrasjon, ingen endring i tilgangskontroll eller i hvilken klient som sendes; `readAllPages` og quizlesingene uendret; B5 og B6 avvist, V9 dekket, ingen endring). **(1) Markørbasert sideinndeling (F1 = B1 = E1 = V2):** `features/generation/queries.ts` — `listCourseFlashcards` leser hver bit med den nye private `readCourseFlashcardChunk`: sortering `document_id, position, id`, `.limit(PAGE_SIZE)`, og hver neste side starter etter den SIST LESTE raden med `.or(`document_id.gt.<d>,and(document_id.eq.<d>,position.gt.<p>)`)` (`(document_id, position)` er unik, fordi `position` er unik per dokument); bare en TOM side avslutter biten (en kort side er ikke slutten, `max_rows` kan være lavere). Radene samles i et `Map` på `id` som sikkerhetsnett mot dobbeltlesing; `readAllPages` brukes ikke lenger her (`PAGE_SIZE` importeres fortsatt fra `lib/supabase/read-all-pages.ts`). Tester: `tests/unit/course-review-reads.test.ts` — falsk klient med `.or`/`.limit`, der et dokument tidligere i sorteringen mister rader og i et annet tilfelle får flere rader mellom side 1 og 2 (ingen urørt kort hoppes over eller leses to ganger; med offset ville begge feilet), og en side 2 som gjentar siste rad fra side 1 (beholdt én gang); de eksisterende testene viser markøren i stedet for intervaller; `tests/security/course-review-structure.test.ts` sjekker markørformen, `limit(PAGE_SIZE)`, stopp på tom side, ingen `.range`/offset og dedupen; `tests/isolation/course-review.test.ts` har en ny test som kjører samme markørform mot dev med `limit(7)` (18 sider, alle 120 kort én gang, samme sett som `listCourseFlashcards`). **(2) Feilkode ved kast (B2):** `countCourseFlashcardsOrZero` kaster en typet `CourseFlashcardCountError` ved et feilsvar og logger i `catch` koden via `countErrorCode` (den typede feilen, eller et kastet objekt med en streng `code`), utelatt når den mangler eller er tom, aldri «undefined»; fortsatt `console.info`. Tester: kast med kode, feilsvar med tom kode. **(3) Erstatningsdokumentet fjernet (B3 = E2 = V3):** `app/courses/[courseId]/repetisjon/review-content.tsx` slår opp hvert korts dokument og legger bare til kort som har det (`flatMap`), med kommentar om at oppslaget ikke kan bomme etter konstruksjonen; `?? documentIds.length` i sorteringen i `listCourseFlashcards` er fjernet; avvik 5 over er rettet. **(4) Typene (E3):** `features/review/review-session.tsx` — props-unionen knytter `course` til `cards: CourseReviewCard[]` (`FlashcardView & { document: SourceDocument }`), mens dokumentmodus har `cards: FlashcardView[]` som før; `CourseReviewCard` eksporteres fra `features/review/index.ts` i stedet for `ReviewCard`, som nå er intern. **(5)–(8) jsdom (V1, V5, V6, V4):** `tests/unit/course-review-session.test.tsx` — eksakte live-region-sekvenser med MutationObserver ved dokumentskifte (`["", "2 av 4 kort igjen"]`), ved retur til første dokument etter et bom (`["", "1 av 3 kort igjen"]`) og ved tom kø (`["", "Du har gått gjennom alle kortene denne runden."]`); fokus på overskriften etter returen og på avsnittet ved tom kø; `MESSAGE_CARD_NOT_FOUND` i kursmodus gir «Last siden på nytt» (kortet og providerens dokument står, `reloadPage` kalles); jsdom-testen for feilet telling har ny tittel («… the failed count gives 0»). Enhetstester for den myke tellingen: `{ count: null, error: null }` gir 0 uten logg, et avvist løfte gir 0 med én logglinje. **(9) Kø med kursliste (V7):** `tests/unit/course-review-reads.test.ts` — `initialQueue` med tre bom i ulike dokumenter og ulik `marked_at`: nyeste først, så resten i kursrekkefølge. **(10) Del 6 (B4 = V8):** ny linje om at `listDocuments` ikke er sideinndelt. **(11) `deferred-work.md` (E4 og offset-kappløpet):** to nye oppføringer, menneskelig beslutning 2026-11-30: bare logget. Resultater: `tsc` rent, `lint` rent, `vitest run tests/unit tests/security` 76 filer / 1544 tester grønne, `tests/isolation/course-review.test.ts` kjørt én gang: 11/11.
- 2026-11-30, prod-feil etter merge (fikset på `fix/5-4-repetisjon-ny-okt`):
  - **Oppdaget:** under prod-verifiseringen. Etter en fullført runde ga «Start repetisjon» samme ferdig-skjerm med 0 kort, og «Avslutt repetisjon» gjorde ingenting.
  - **Ikke en regresjon fra 5.4.** Den samme feilen fantes i dokumentrepetisjonen fra Story 3.1 siden 2026-11-16.
    - Reprodusert i ekte nettleser mot dev i begge moduser: runde 1 → «Avslutt» → «Start repetisjon» med klientnavigasjon.
    - En full omlasting ga alltid en frisk økt.
    - Kø, teller og bom-gjeninnsetting oppførte seg som 3.1 over dokumentgrensen: telleren går ikke ned ved «Kunne den ikke», og kortet kommer tilbake etter høyst 5 andre. Hypotesen om `key={document.id}` (beslutning 11) stemte ikke; tilstanden ligger over den keyede rammen.
  - **Rotårsak:** `cacheComponents: true`. Next.js holder de 3 sist besøkte rutene skjult i React `<Activity>` i stedet for å fjerne dem, og viser dem igjen med klienttilstanden. En ny navigasjon til samme URL viste derfor den gamle økten, med tom kø og `exitingRef` fortsatt satt fra første «Avslutt».
  - **Fiks** i `features/review/review-session.tsx`, gjelder begge moduser:
    - `ReviewSession` nøkles på `useRouter().bfcacheId`. Den endres ved push/replace, også `<Link>`; den er den samme ved tilbake/frem og `router.refresh()`. Ny start gir dermed en frisk økt, mens tilbake/frem bevarer økten. Dette er Next-dokumentasjonens anbefalte mønster (`preserving-ui-state.md`).
    - En `useLayoutEffect`-opprydding nullstiller avslutningsvernet når siden skjules.
    - `queue.ts`, lagringen og dataflyten er uendret.
  - **Tester:** `tests/unit/review-session-fresh.test.tsx` (7). Fire av dem feiler uten fiksen.

## Review Triage Log

Pass 1 (2026-11-30). B = blind hunter, E = edge-case hunter, V = verification gap. 19 funn (B1–B6, E1–E4, V1–V9), ingen høy-alvorlige; ett reelt defekt (B1 = E1 = V2). Verdikter på de sju navngitte risikoene og tilgjengelighet:

- **R1 (tilgangskontroll):** alle tre SAFE. Hvert kallsted bruker brukerens sesjon: `review-content.tsx` (`createClient()` → `loadCourseReview`) og kurssiden (`countCourseFlashcardsOrZero(supabase, …)` etter `getClaims`/`getCourse`/`notFound`). Ingen admin-klient i noen ny vei. `loadCourseReview` går `getClaims` → `getCourse` (misdannet id gir `notFound()` uten spørring; fremmed/ukjent skjules av RLS) → `listDocuments` → kort filtrert på de dokument-id-ene → merker for de kort-id-ene. `documents!inner`-tellingen er entydig (én FK) og følger documents-RLS. På dev fikk B 0 for As kurs og 0 rader på As dokument-id-er. Strukturtesten dekker alle ti filer.
- **R2 (kappløp):** ett reelt funn (B1 = E1 = V2, se tabellen). To faner som merker samme kort: siste skriving vinner (upsert på `flashcard_id`, `marked_at` fra triggeren), og ingen av øktene leser merker på nytt underveis. Det er godtatt i del 6.
- **R3 (dokumentmodus uendret):** alle tre SAFE, linje for linje mot `main`.
  - `listHref` er fortsatt `/documents/{id}/flashcards`. Dokumentgrenen av `frame` er byte-identisk, med live-regionen på samme sted i samme `div`. Ingen ny provider; siden leverer den.
  - Chipen får `documentName={undefined}` og viser fortsatt «Kilde:». Tekster, fremdrift og fokus er uendret.
  - `listFlashcardMarks` gir fortsatt ett kall for 100 id-er eller færre, med samme feilmelding.
  - 3.1-testfilene er urørt (`git diff main` tom), og de sjekker tekster, navigasjonsmål, fremdrift, fokus og eksakte live-region-sekvenser.
- **R4 (live-region og fokus ved dokumentskifte):** B og E SAFE; V delvis (testhull).
  - Kursmodus returnerer `[CourseReviewFrame, liveRegion]`, så live-regionen er alltid andre barn og monteres aldri på nytt. `announce` kalles én gang per lagring (tøm og sett, 100 ms), så ingen kunngjøring dobles eller går tapt.
  - `[turn]`-effekten kjører etter commit, når `headingRef` peker på den nye `h2`. Fokus havner der, aldri på `<body>`, bortsett fra det samme korte vinduet mellom commit og effekt som dokumentmodus har.
  - Tom kø: kolonnen monteres på nytt, og `doneRef` får fokus.
  - Lukker man kildevisningen, går fokus tilbake til chipen i samme provider.
  - Et dokumentskifte mens kildevisningen er åpen kan ikke nås: chipen er `inert` under lagring, den delte visningen på desktop skjuler merkeknappene, og Sheet på mobil er modal.
  - Forskjell fra dokumentmodus: live-regionen er aldri skjult når kildevisningen er åpen. Det er en forbedring.
  - Testhull V1 og V5.
- **R5 (erstatningsdokument):** alle tre: kan ikke nås. Kortene leses med `.in("document_id", …)` fra den samme dokumentlisten som bygger `documentsById`. Et dokument slettet mellom lesingene tar kortene med seg (cascade) og etterlater ingen kort med ukjent dokument. RLS på `documents` og `flashcards` er lik, og FK-en `(document_id, user_id)` holder dem konsistente. Om grenen likevel ble nådd: «Kilde:» uten navn, `sourceKindOf("")` gir `"text"`, og visningen leser riktig dokument-id. Ingen krasj, ikke feil dokument. Begrunnelsen i avvik 5 (et kappløp) er feil (B3 = E2 = V3).
- **R6 (myk telling):** E SAFE; B lavt funn (B2); V delvis (V4).
  - Tellingen og ruten tar med de samme dokumentene uansett status (beslutning 8), under samme RLS.
  - Eneste andre vei ut av takt er over 1000 dokumenter i ett kurs (B4 = V8).
  - Feilen logges med `console.info`, som prosjektets konvensjon (5.3), men `catch`-grenen kaster bort feilen helt.
- **R7 (flytting av `readAllPages`):** alle tre SAFE. Ordrett diff mot `main:features/quiz/queries.ts` er IDENTICAL. `PAGE_SIZE` er fortsatt 1000, med samme feiltekst og samme stopp på tom side. `features/quiz/queries.ts` videreeksporterer begge, og quiztestene kjører hele oppførselen gjennom videreeksporten. Ingen importsyklus.
- **Tilgjengelighet:** alle tre SAFE.
  - Den nye knappen er en ekte `<a>` (`Button asChild`, standardvariant, samme kontrast som «Last opp») i samme `HideWhileSourceView`, og det finnes ingen andre lenker med navnet «Start repetisjon» på siden.
  - Ruten har én h1 «Repetisjon» med kursnavnet i en `<p>` og h2 «Kort N» med fokus. Med kildevisningen åpen på desktop gjentar provideren tittelen som en sr-only h1.

| # | Funn | Dom | Bevis | Rute |
|---|------|-----|-------|------|
| B1 = E1 = V2 | **Sideinndeling med offset kan hoppe over eller doble kort i dokumenter ingen har rørt.** Gjelder en bit med over 1000 kort (omtrent 17 dokumenter à 60 eller flere). Regenereres eller slettes et dokument som sorteres før sidegrensen mellom side 1 og side 2, forskyves resten. Stabil sortering på `document_id, position, id` hjelper ikke mot innsetting eller sletting når man leser med offset. Bryter beslutning 12 («ingenting kuttes stille»). Et dobbelt kort-id ligger to ganger i køen: samme «Kort N» vises to ganger, Y i «X av Y» blir for høy, og kortet må merkes «Kunne den» to ganger. Ingen krasj. Det regenererte dokumentets nye id-er blir uansett ikke lest; de gamle id-ene havner i køen og gir «Last siden på nytt» (godtatt i beslutning 7). | lav (sannsynlighet) / bryter beslutning 12 | `features/generation/queries.ts:398-417`; `lib/supabase/read-all-pages.ts:22-29`. E på dev (rullet tilbake, 20 dokumenter à 60, det første regenerert mellom sidene): til 50 kort gir 1190 rader, 10 kort fra et urørt dokument hoppet over; til 60 gir 1200 rader, 10 dobbelt fra et urørt dokument | forslag: rettes nå — keyset-sideinndeling på samme sortering. Neste side starter etter siste leste `(document_id, position)` via `or(document_id.gt.X,and(document_id.eq.X,position.gt.P))`; `position` er unik per dokument. Les til en tom side, og fjern duplikater på `id` som sikkerhetsnett. Enhetstest med en falsk klient der raden forskyves mellom sidene, og der side 2 gjentar siste rad fra side 1. Etter min vurdering dekket av frossen tekst (beslutning 12 og 17: «side for side til en tom side, med stabil sortering `document_id, position, id`»). Ikke en ny avveining; se flagg F1. `readAllPages` med offset i quizlesingene har samme teoretiske kappløp fra før 5.4: føres i `deferred-work.md` |
| B2 | Feil i tellingen er lett å overse: `catch {}` kaster bort feilen (ingen kode eller melding), og den bruker ikke hjelperen fra 5.3 som henter feilkoden | lav | `features/generation/queries.ts:448-476` | forslag: rettes nå — hent kode eller melding i `catch` som `listCourseQuizHistoryOrEmpty` gjør. Nivået beholdes (`console.info`, prosjektets konvensjon). Test |
| B3 = E2 = V3 | Erstatningsdokument-grenen (avvik 5) kan ikke nås, og begrunnelsen (kappløp) er feil | nit | `review-content.tsx:28-38`; `queries.ts:417` (`?? documentIds.length`) | forslag: rettes nå — fjern grenen (kort uten dokument i kartet filtreres bort, med kommentar om at det er umulig etter konstruksjonen) og rett avvik 5 i Implementasjonsnotater |
| E3 | Typen tillater et kort uten dokument i kursmodus: chipen blir uten navn, og UX-DR5 brytes uten kompileringsfeil | nit | `review-session.tsx:81` | forslag: rettes nå — knytt `document` til kursgrenen av props-unionen |
| V1 | Teksten i live-regionen ved dokumentskifte i kursmodus er ikke sjekket. Det er bare testet at noden beholder identiteten og at det finnes én | middels (test) | `course-review-session.test.tsx:250-266` | forslag: rettes nå — MutationObserver-sekvens som i `review-session.test.tsx:199-212` (`["", "2 av 4 kort igjen"]`) ved dokumentskifte, ved retur etter et bom og ved tom kø |
| V5 | Fokus i kursmodus er sjekket for bare én overgang | lav (test) | `course-review-session.test.tsx:195, 220` | forslag: rettes nå — fokus på overskriften etter retur fra dokument B til A, og på «Du har gått gjennom …» ved tom kø |
| V4 | Myk telling: `{count: null, error: null}` og et avvist løfte (ikke et synkront kast) er ikke testet; jsdom-testens tittel lover at siden rendres | lav (test) | `course-review-reads.test.ts:294-308`; `queries.ts:461` | forslag: rettes nå — én enhetstest for hvert tilfelle; gi jsdom-testen ny tittel |
| V6 | Feilstier i kursmodus (`MESSAGE_CARD_NOT_FOUND` med «Last siden på nytt», mislykket lagring ved avslutning) arves fra 3.1-testene | nit | rad 13 | forslag: rettes nå — én test i kursmodus med `MESSAGE_CARD_NOT_FOUND` (dekker også samspillet mellom provider og feiltilstand) |
| V7 | Rad 2 har ingen enhetstest med flere bom på tvers av dokumenter (bare isolasjonstesten) | nit | `review-queue.test.ts` | forslag: rettes nå — tre bom i ulike dokumenter med ulik `marked_at`: nyeste først, resten i kursrekkefølge |
| B4 = V8 | `listDocuments` har ingen sideinndeling: et kurs med over 1000 dokumenter (`max_rows`) mister kort stille, og tellingen (head count) blir høyere enn det ruten viser | nit | `features/documents/queries.ts:29-33` | forslag: linje i del 6; ingen endring (beslutning 12 gjelder kort og merker; praktisk uoppnåelig) |
| E4 | Merkene leses én bit om gangen ved start (60 kall for 6000 kort) | lav (ytelse) | `features/review/queries.ts:28-36` | forslag: utsatt — del 6 godtar at starttiden vokser; `deferred-work.md` (begrenset parallellitet) |
| B5 | RSC-dataene gjentar dokumentet for hvert kort | nit | `review-content.tsx:30` | avvist — liten nyttelast for realistiske kurs; ingen endring |
| B6 | Kommentaren i `listFlashcardMarks` sier «at most 60 cards»; reviewer verifiserte ikke | nit | `features/review/queries.ts:14-21` | avvist — stemmer (`lib/ai/flashcards.ts`, `clamp(…, 5, 60)`) |
| V9 | Spec-filen er ikke sporet i git, så den frosne teksten kan ikke sjekkes mot godkjent versjon | nit | `git status` | dekket — sjekksummen for den frosne blokken er uendret etter implementasjonen (`f9156db4…`), og filen committes med story-en |

**Flagg for koordinatoren (ikke rutet til brukeren ennå):**
- **F1 (B1 = E1 = V2):** kan være en avveining. Jeg vurderer at den er dekket av frossen tekst. Beslutning 12 krever at ingenting kuttes stille, og beslutning 17 beskriver lesingen som «side for side til en tom side, med stabil sortering `document_id, position, id`». Keyset-sideinndeling på den samme sorteringen oppfyller begge bokstavelig, mens dagens offset-lesing bryter beslutning 12 ved samtidige endringer. Alternativet, mindre biter (16 dokumenter, så en bit aldri krysser en side), ville avvike fra beslutning 17s «biter på `IDS_PER_REQUEST`» og ville krevd reforhandling. Derfor foreslås keyset.
- Ingen andre funn berører frossen tekst. B3/E2 retter bare et avvik i Implementasjonsnotater, ikke del 0–5.

Pass 2 (2026-11-30, patchrunde), status per rad. F1 ble avgjort av koordinatoren som en korrekthetsrettelse innenfor beslutning 12 og 17, ikke som en ny avveining:

- **B1 = E1 = V2 (F1)** — rettet.
  - `listCourseFlashcards` leser hver bit med keyset-sideinndeling. Sorteringen er uendret (`document_id, position, id`), med `.limit(PAGE_SIZE)`. Neste side starter etter siste faktisk leste rad (`or(document_id.gt.…,and(document_id.eq.…,position.gt.…))`). Bare en tom side avslutter. Rader dedupliseres på `id`.
  - `readAllPages` og quizlesingene er uendret. Offset-kappløpet deres fantes før 5.4 og er ført i `deferred-work.md`.
  - **Enhet:** rader slettes og settes inn i et tidligere dokument mellom side 1 og 2. Hvert urørt kort kommer nøyaktig én gang; en offset-lesing ville feilet begge tilfellene. Side 2 gjentar siste rad fra side 1, og kortet beholdes én gang.
  - **Struktur:** markørformen, `limit(PAGE_SIZE)`, stopp på tom side, deduplisering, ingen `.range`.
  - **Isolasjon mot dev:** samme markørspørring med `limit(7)` gir 18 sider og alle 120 kort én gang.
- **B2** — rettet. En feilrespons kaster en typet `CourseFlashcardCountError`. `catch` logger `countErrorCode(error)`: koden når den finnes, ellers utelatt, aldri «undefined». Fortsatt `console.info`. Tester for kast med kode og for feilrespons med tom kode.
- **B3 = E2 = V3** — rettet. Erstatningsdokument-grenen og `?? documentIds.length` er fjernet. `review-content.tsx` slår opp med `flatMap`, med en kommentar om at oppslaget ikke kan bomme etter konstruksjonen. Avvik 5 i Implementasjonsnotater er rettet.
- **E3** — rettet. I props-unionen gir `course` alltid `cards: CourseReviewCard[]` (`FlashcardView & { document: SourceDocument }`); dokumentmodus beholder `FlashcardView[]`. tsc håndhever det.
- **V1** — rettet. jsdom-tester med MutationObserver sjekker nøyaktige sekvenser:
  - ved dokumentskifte `["", "2 av 4 kort igjen"]`;
  - ved retur til første dokument etter et bom `["", "1 av 3 kort igjen"]`;
  - ved tom kø `["", "Du har gått gjennom alle kortene denne runden."]`.
- **V5** — rettet. Fokus på «Kort 1» etter retur til første dokument, og på avslutningsavsnittet ved tom kø.
- **V4** — rettet. `{ count: null, error: null }` gir 0 uten logg; et avvist løfte gir 0 med én logglinje. jsdom-testen har fått ny tittel.
- **V6** — rettet. I kursmodus gir `MESSAGE_CARD_NOT_FOUND` at kortet og dokumentet beholdes, «Last siden på nytt» vises, og klikket kaller `reloadPage`.
- **V7** — rettet. Enhetstest av `initialQueue` med tre bom i ulike dokumenter (nyeste først) og et `knew`, deretter resten i kursrekkefølge.
- **B4 = V8** — dokumentert: ny linje i del 6, ingen kodeendring.
- **E4** — utsatt: `deferred-work.md` (bitene leses etter hverandre; mulig retting er begrenset parallellitet), sammen med offset-kappløpet i `readAllPages`. Menneskelig beslutning 2026-11-30: bare logget.
- **B5, B6** — avvist, ingen endring. **V9** — dekket.

**Verifisering etter patchen (2026-11-30):**
- Agenten: `tsc` 0, `lint` 0, `tests/unit` + `tests/security` 76 filer / 1544 tester, `tests/isolation/course-review.test.ts` 11/11.
- Koordinatoren: `tsc` 0, `lint` 0, `npx next build` grønt. `npm test`: 92 filer / 1887 tester, 1 feilet. Feilen var et tidsavbrudd (30 s) i `tests/isolation/short-answer.test.ts` V8, kortsvar-kode som 5.4 ikke rører. Filen alene ga 26/26.
- Sjekksummen for den frosne blokken er uendret (`f9156db4…`).

## Verifisering

- **Prod, menneskelig verifisering (2026-11-30):** i ekte nettleser mot prod (`aistudybuddy-plum.vercel.app`), etter merge `9ea6bfe` og fiksen `b8aaa72` (Vercel success; ingen migrasjon i 5.4). Alle 9 punktene i den manuelle sjekklisten er bekreftet:
  - **Gruppering per dokument:** kortene kommer gruppert per dokument i dokumentlistens rekkefølge (nyeste først), med `position` innad (beslutning 2).
  - **Navigasjon:** «Start repetisjon» står rett under «Last opp» og fører til `/courses/[courseId]/repetisjon` (beslutning 1, 3).
  - **Overskrift:** h1 «Repetisjon» med kursnavnet under (beslutning 10).
  - **Kildechip:** «Kilde: <dokumentnavn>, s. N», og kildevisningen følger kortets dokument (beslutning 11, UX-DR5).
  - **Teller over hele kurset:** «Kort N» og «X av Y kort igjen» gjelder hele kurset (beslutning 9).
  - **Delte merker begge veier (beslutning 5):** testet med riktig metodikk: merk feil, avslutt med en gang, sjekk i den andre visningen. Merket kortet så «Kunne den» da det kom tilbake i samme økt, ble merket overskrevet som spesifisert (siste merke gjelder). Prod-tidsstemplene 2026-11-30 12:39 UTC bekreftet at det var det som skjedde i et første forsøk.
  - **Bommet kort først:** et kort sist merket «Kunne den ikke» kommer først i ny økt (FR21).
  - **Avslutt midt i økten:** venter på lagringen og går til kurssiden (beslutning 15, 16).
  - **Tomt kurs:** ingen «Start repetisjon» (beslutning 4).
- **Feil funnet og fikset underveis, ikke en regresjon fra 5.4:**
  - **Symptom:** etter en fullført runde ga «Start repetisjon» med klientnavigasjon samme ferdig-skjerm med 0 kort, og «Avslutt repetisjon» gjorde ingenting.
  - **Rotårsak:** `cacheComponents`/Activity bevarte klienttilstanden til ruten. Feilen fantes også i dokumentrepetisjonen fra Story 3.1 siden 2026-11-16.
  - **Fiks:** `9655de9`, merget som `b8aaa72`, i `features/review/review-session.tsx`: nøkkel `useRouter().bfcacheId` og nullstilling av avslutningsvernet når siden skjules.
  - **Dokumentasjon:** Implementasjonsnotater i denne spec-en og i spec 3.1.
- **Automatiske tester og bygg:**
  - Etter patchrunden: `npx tsc --noEmit` 0; `npm run lint` 0; `npx next build` grønt; `npm test` 92 filer / 1887 tester grønne (2026-11-30, ren kjøring etter pause); `npm run test:e2e` 1/1.
  - Med fiksen: `npm test` 93 filer / 1894 tester grønne (ren kjøring, hele utskriften lagret); `npm run test:e2e` 1/1.
- **Nettlesersjekk mot dev** (prod-build, Edge, 2026-11-30): 9/9 før merge (`smoke54`). Fiksen er i tillegg verifisert i nettleser i begge moduser:
  - ny start etter fullført runde gir frisk økt;
  - «Avslutt» virker hver gang;
  - tilbake-knappen bevarer økten;
  - delte merker kurs → dokument og dokument → kurs.
