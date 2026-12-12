---
title: 'Story 3.1: Repetere flashcards for et dokument'
type: 'feature'
created: '2026-11-16'
status: 'done'
route: 'dispatch'
review_loop_iteration: 0
baseline_commit: '2568bc9a9b1d6f417248e134928ede781a31797d'
context:
  - '{project-root}/.docs/implementation-artifacts/epic-1-context.md'
  - '{project-root}/.docs/implementation-artifacts/spec-2-3-nokkelbegreper-flashcards.md'
  - '{project-root}/.docs/implementation-artifacts/spec-2-5-kvalitetssjekk-og-verifiseringsmerker.md'
  - '{project-root}/.docs/implementation-artifacts/spec-2-6-apne-kildesiden.md'
  - '{project-root}/.docs/planning-artifacts/epics.md'
  - '{project-root}/.docs/planning-artifacts/architecture/architecture-ai-study-buddy-2026-10-19/ARCHITECTURE-SPINE.md'
  - '{project-root}/.docs/planning-artifacts/ux-designs/ux-ai-study-buddy-2026-10-19/DESIGN.md'
  - '{project-root}/.docs/planning-artifacts/ux-designs/ux-ai-study-buddy-2026-10-19/EXPERIENCE.md'
---

# Story 3.1 — Repetere flashcards for et dokument

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Historie

Som student vil jeg gå gjennom et dokuments flashcards og merke om jeg kunne
hvert kort, slik at jeg øver mer på kortene jeg ikke kan ennå.

**Akseptansekriterier** (fra epics.md, ordrett — se også FR-20/FR-21 i PRD-en):

- Gitt et dokument med flashcards, når studenten starter en repetisjon, så
  vises ett kort av gangen, forside først, med baksiden synlig på forespørsel,
  og hver side viser kortets verifiseringsmerke (FR20, UX-DR3).
- Gitt et avslørt kort, når studenten merker det "Kunne den" eller "Kunne den
  ikke", så lagres merket i `flashcard_marks` (`flashcard_id` unik, `user_id`,
  `mark` `knew` | `did_not_know`, `marked_at`), skrevet bare av
  `features/review` (AD-11, FR21). Et kort merket "Kunne den ikke" kommer
  tilbake etter høyst 5 andre kort, inntil det merkes "Kunne den"; denne
  rekkefølgen er klient-side (FR21).
- Gitt en ny repetisjon, når den starter, så kommer kortene sist merket
  "Kunne den ikke" først (FR21).
- Gitt en repetisjon i gang, når studenten avslutter den, så lagres merkene
  gjort så langt (FR20), og `flashcard_marks` følger AD-2, kaskaderer fra sitt
  kort, og dekkes av isolasjonstestene.

## Beslutninger

1. **Egen rute** `/documents/[documentId]/repetisjon`, ikke en modus på dagens
   flashcard-liste. Følger samme mønster som sammendrag/nøkkelbegreper/
   flashcards (egne ruter). Kildevisningen fra Story 2.6 er til sammenligning
   ikke en egen rute, men et lag over en side — den kobles inn i den nye ruten
   på samme måte som i de andre materialsidene. "Start repetisjon"-knappen
   står på flashcard-listesiden (`/documents/[documentId]/flashcards`),
   øverst, synlig bare når dokumentet har minst ett kort.
2. **Bommet-kort-avstand: fast 5, med en entydig algoritme.** Køen er en
   liste der hodet er gjeldende kort. Når et kort merkes "Kunne den ikke",
   fjernes det *først* fra hodet, og settes deretter inn på indeks
   `min(5, gjenværende lengde)` i den resterende listen. Denne rekkefølgen
   (fjern før sett inn) garanterer at høyst 5 andre kort vises før det kommer
   tilbake, uansett hvor mange ganger et kort bommes på rad, og uten
   spesialregler for kollisjoner (et tidligere bommet kort har alltid rykket
   minst én plass frem før neste innsetting kan nå det). Hvis bare ett kort
   gjenstår og det bommes, kommer det tilbake med én gang — det oppfyller AC-
   en ("høyst 5").
3. **Kildevisningen fra Story 2.6 kobles inn nå.** Hvert kort får **én**
   `ItemSourceChip` ("Kilde: s. N") plassert under kortet, synlig uansett om
   forsiden eller baksiden vises (kortet har bare ett sett `source_pages`,
   felles for begge sider — ikke to chip-er). Siden pakkes inn i en egen
   `SourceViewProvider` med `title="Repetisjon"` (bekreftet uavhengig av
   `MaterialShell`).
4. **Øktslutt kun ved eksplisitt "Avslutt repetisjon".** Ingen automatisk
   "ferdig"-tilstand. Knappen er alltid synlig og tar studenten tilbake til
   flashcard-listesiden. Hvis køen blir tom før studenten avslutter selv (alle
   kort er merket "Kunne den" minst én gang), vises en enkel
   "Du har gått gjennom alle kortene denne runden."-melding med
   "Avslutt repetisjon" fortsatt synlig.
5. **`marked_at` settes av databasen, aldri av klienten.** En trigger
   overstyrer alltid `marked_at` til `now()` ved insert og update, uavhengig
   av hva klienten sender inn. Unngår klokke-skjevhet (samme lærdom som Story
   2.2 sin regresjon rundt server-/nettleserklokke).
6. **Skriving skjer umiddelbart per merke**, ikke samlet ved øktslutt. Hvert
   klikk på "Kunne den"/"Kunne den ikke" trigger med det samme en Server
   Action (`markFlashcard`) i `features/review` som gjør en upsert i
   `flashcard_marks`, med brukerens egen sesjon (aldri service role). Dette
   oppfyller AC-en ("merkene gjort så langt lagres") uansett om fanen lukkes
   brått.
7. **Fremdriftsvisning viser "X av Y kort igjen"**, ikke "Kort N av M" — der Y
   er totalt antall kort i dokumentet og X er antall kort som ennå ikke er
   merket "Kunne den" i denne økten.
8. **"Rediger" er eksplisitt utenfor omfang i repetisjonen** (hører til Epic 4,
   Story 4.1). Kortene i repetisjonen er kun til lesing og merking, uten noen
   redigeringsknapp.

## Standardvalg

- **Rekkefølge ved øktstart:** (1) kort med `mark = 'did_not_know'`, sortert
  synkende på `marked_at` (sist bommet først, per AC), (2) deretter resten av
  kortene (umerkede og tidligere "Kunne den"-kort) i dokumentets naturlige
  `position`-rekkefølge. Ingen dato-planlegging eller ease-faktorer (PRD:
  eksplisitt utenfor omfang).
- **"Kunne den":** kortet fjernes fra den aktive køen for resten av økten
  (vises ikke igjen, selv om det tidligere var bommet).
- **Knappetekster:** "Vis baksiden" (avslør), "Kunne den", "Kunne den ikke",
  "Avslutt repetisjon", "Start repetisjon" (på flashcard-listesiden).
- **Tastatur og fokus:** ingen egen fokus-på-kort-mekanikk. "Vis baksiden",
  "Kunne den", "Kunne den ikke" og "Avslutt repetisjon" er vanlige,
  fokuserbare knapper — Tab og Enter/Mellomrom virker på dem uten noen
  tilpasset håndtering, i tråd med regelen om ingen globale ett-tasts
  snarveier. Når et nytt kort vises, flyttes fokus til kortets overskrift
  (samme mønster som "Side N av M" i kildevisningen), og én `aria-live="polite"`
  -region på siden kunngjør fremdriften ("X av Y kort igjen") og at baksiden
  ble vist.
- **Verifiseringsmerke og UX-DR4:** vises på både forside og bakside,
  identisk med merket på flashcard-listesiden — gjenbruk `VerificationBadge`,
  `UnverifiedReason` og `itemCardClass` slik `flashcard-list.tsx` allerede
  gjør, inkludert begrunnelseslinjen og den ravfargede venstrekanten for
  ikke-verifiserte kort. Korttekstens `lang`-attributt gjenbrukes fra samme
  kilde som flashcard-listen bruker (jobbens språk).
- **Tomt dokument:** "Start repetisjon"-knappen skjules på flashcard-
  listesiden når dokumentet har 0 kort. Direkte navigering til
  `/documents/[id]/repetisjon` for et slikt dokument viser samme
  "Ingen flashcards ennå."-melding som listesiden, ikke en tom kø.
- **Lagringsfeil:** hvis `markFlashcard` feiler (nettverksfeil, utløpt
  sesjon, kortet borte fordi flashcards ble regenerert midt i økten), blir
  kortet stående (køen går ikke videre), en inline feiltekst vises ved
  knappene med en "Prøv igjen"-knapp som sender samme merke på nytt, i tråd
  med UX-DR17 sitt mønster for serverfeil. Unntak (menneskelig beslutning
  2026-11-16): er kortet borte, vises "Last siden på nytt" i stedet for
  "Prøv igjen"; er sesjonen utløpt, vises en lenke til innlogging. Ingen av
  dem hopper over kortet.
- **Dobbeltklikk:** "Kunne den" og "Kunne den ikke" er `aria-disabled` mens en
  lagring for gjeldende kort pågår.
- **"Avslutt repetisjon" under en pågående lagring:** navigeringen venter til
  den pågående lagringen er avgjort (lykkes, eller feiler og vises med
  "Prøv igjen") før den faktisk navigerer bort, slik at AC-ens garanti
  ("merkene gjort så langt lagres") holder også ved rask avslutning. En
  lagring som ikke er avgjort etter 20 s regnes som feilet ("Prøv igjen"),
  så "Avslutt repetisjon" alltid kan fullføres (menneskelig beslutning
  2026-11-16).
- **Sideomlasting midt i en økt:** en vanlig omlasting bygger køen helt på
  nytt fra databasens lagrede merker (samme logikk som ved øktstart). Ingen
  tapt data utover det som ikke var lagret ennå.
- **Informasjonslekkasje ved kryssende konflikt (lav risiko, bevisst
  akseptert):** hvis bruker A sender et merke med en `flashcard_id` som
  faktisk tilhører bruker B, skiller databasefeilen seg avhengig av om B
  allerede har et merke på det kortet (unik-konflikt, feilkode 42501) eller
  ikke (fremmednøkkel-brudd, feilkode 23503). Dette krever at A allerede
  kjenner B sin kort-UUID, som aldri eksponeres noe sted i grensesnittet.
  Ingen egen oppslagslogikk bygges for å skjule forskjellen nå.

## Grenser

**Alltid:**
- Skriv til `flashcard_marks` bare via en Server Action i `features/review`,
  med brukerens egen sesjon (aldri service role).
- Hold rekkefølge-logikken (kø, bom-innsetting, sortering ved start)
  utelukkende på klienten (AD-11).
- La databasen sette `marked_at` via trigger, ikke klienten.
- Skjul baksiden til studenten eksplisitt ber om å se den.
- Gjenbruk `SourceChip`/`SourceView`/`SourceViewProvider`,
  `VerificationBadge`/`UnverifiedReason`/`itemCardClass` og
  `listFlashcards` (fra `features/generation/queries.ts`) uendret — ikke
  gjenskap logikk `features/review` kan importere direkte.
- Krev samme innloggings- og eierskapssjekk (`getDocument` + `notFound()` for
  ukjente/andres dokument-id-er) som de andre materialsidene.

**Aldri:**
- Ikke la klienten sende `marked_at` som blir brukt direkte.
- Ikke tillat sletting av `flashcard_marks`-rader via API-et — bare kaskade
  fra `flashcards` (ved sletting av dokument eller når `replace_material`
  erstatter kortene) fjerner rader.
- Ikke bygg noen dato-planlegging, ease-faktorer eller SM-2/FSRS-lignende
  algoritme (eksplisitt utenfor omfang i PRD-en).
- Ikke legg til en redigeringsknapp i repetisjonsvisningen.
- Ikke la repetisjonssiden anta noe om `MaterialShell` — den er sin egen,
  selvstendige rute, men trenger samme AppHeader-oppsett som de andre
  dokumentsidene (kildevisningens fullbredde-lag på PC forutsetter det).
- Ikke hopp automatisk videre til neste kort ved en mislykket lagring.

## I/O-matrise

| # | Input | Handling | Output |
|---|---|---|---|
| 1 | Åpne `/documents/[id]/flashcards` for et dokument med kort | Last liste | "Start repetisjon"-knapp øverst |
| 2 | Klikk "Start repetisjon" | Naviger | `/documents/[id]/repetisjon` lastes, bygger kø |
| 3 | Åpne repetisjonssiden første gang i en økt | Hent kort (via `listFlashcards`) + marks | Kø bygd per Standardvalg, første kort vist (forside), fokus på kortets overskrift |
| 4 | Klikk "Vis baksiden" | Klient-tilstand | Baksiden vises, begge sider har verifiseringsmerke, live-region kunngjør det |
| 5 | Klikk "Kunne den" på et avslørt kort | `markFlashcard(id, 'knew')` | Rad upsertet, kortet fjernes fra kø, neste kort vises og får fokus |
| 6 | Klikk "Kunne den ikke" på et avslørt kort | `markFlashcard(id, 'did_not_know')` | Rad upsertet, kortet satt inn på `min(5, gjenværende lengde)`, neste kort vises |
| 7 | Klikk kortets `ItemSourceChip` ("Kilde: s. N") | `useSourceView().open(...)` | `SourceView` åpner side N, fokus flyttes dit |
| 8 | Lukk kildevisningen (Esc/"Lukk") | — | Fokus tilbake til chip, repetisjonens tilstand uendret |
| 9 | Klikk "Avslutt repetisjon" når som helst | Vent på pågående lagring, naviger | Tilbake til flashcard-listesiden, alle merker gjort så langt er lagret |
| 10 | Køen blir tom (alle kort merket "Kunne den") uten at studenten har avsluttet | Klient-tilstand | Melding "Du har gått gjennom alle kortene denne runden.", "Avslutt repetisjon" fortsatt synlig |
| 11 | Start en ny repetisjon senere | Hent kort + marks på nytt | Sist bommede kort (etter `marked_at`) kommer først |
| 12 | "Lag studiemateriell" kjøres på nytt for dokumentet (ny jobb) | `replace_material` sletter de gamle kortene i samme transaksjon | `flashcard_marks` kaskaderer bort automatisk (ingen egen kode) |
| 13 | Dokumentet slettes | Kaskade fra `documents` | Alle underliggende rader, inkl. `flashcard_marks`, forsvinner |
| 14 | En annen students `flashcard_id` sendes til `markFlashcard` | RLS + sammensatt FK | Avvist — ingen rad skrevet eller lest (se Standardvalg om feilkode-forskjellen) |
| 15 | Isolasjonstest: bruker A prøver å lese/skrive bruker B sine marks | RLS | Nektet, dekket av isolasjonstestsuiten |
| 16 | Ikke innlogget student åpner `/repetisjon` | Sesjonssjekk | Omdirigert til innlogging, samme som andre dokumentsider |
| 17 | `/repetisjon` åpnes for en `documentId` som ikke finnes eller tilhører en annen bruker | `getDocument` + `notFound()` | 404-side, samme mønster som de andre materialsidene |
| 18 | Dokumentet har 0 flashcards | Skjult knapp på listesiden; direkte navigering viser samme tomme-melding | Ingen tom kø vises noensinne |
| 19 | `markFlashcard` feiler (nettverk, utløpt sesjon, kortet borte) eller er ikke avgjort etter 20 s | Kortet blir stående, inline feil + "Prøv igjen" (kortet borte: "Last siden på nytt"; utløpt sesjon: lenke til innlogging), knappene `aria-disabled` til forsøket er avgjort | Ingen kort hoppes automatisk over |
| 20 | Dobbeltklikk på "Kunne den"/"Kunne den ikke" | `aria-disabled` mens forrige lagring for kortet pågår | Bare én skriving per klikk |
| 21 | Sideomlasting (F5) midt i en økt | Ny henting fra databasen | Køen bygges på nytt fra lagrede merker, som ved vanlig øktstart |

</frozen-after-approval>

## Kodekart

- `supabase/migrations/<ny_tidsstempel>_flashcard_marks.sql`:
  - `alter table public.flashcards add constraint flashcards_id_user_id_key unique (id, user_id);` (mal: `courses_id_user_id_key`).
  - Ny tabell `flashcard_marks`: `id uuid primary key default gen_random_uuid()`,
    `flashcard_id uuid not null`, `user_id uuid not null references auth.users (id) on delete cascade`,
    `mark text not null check (mark in ('knew','did_not_know'))`,
    `marked_at timestamptz not null default now()`,
    `constraint flashcard_marks_flashcard_owner_fkey foreign key (flashcard_id, user_id) references public.flashcards (id, user_id) on delete cascade`,
    `constraint flashcard_marks_flashcard_id_key unique (flashcard_id)`.
  - Trigger `before insert or update` som setter `new.marked_at = now()` ubetinget.
  - RLS: én `for all`-eierpolicy (`using (user_id = (select auth.uid())) with check (...)`), samme mønster som `flashcards`.
  - Rettigheter: `revoke all ... from anon, authenticated;` først, så
    `grant select, insert on table public.flashcard_marks to authenticated;` og
    `grant update (flashcard_id, user_id, mark) on table public.flashcard_marks to authenticated;`
    (kolonnespesifikt — dekker PostgREST sin `ON CONFLICT (flashcard_id) DO UPDATE SET …` for alle tre kolonnene uten å åpne for mer). `id`/`marked_at` kan aldri skrives av klienten. `grant all ... to service_role;`.
- `features/review/mark-actions.ts` (ny) — Server Action `markFlashcard(flashcardId, mark)`, upsert med `onConflict: 'flashcard_id'`.
- `features/review/queries.ts` (ny) — henter bare `flashcard_marks` for dokumentets kort; kort-dataene (front/back/verification/lang/sourcePages) hentes via `listFlashcards` fra `features/generation/queries.ts`, ikke reimplementert.
- `features/review/review-session.tsx` (ny, klientkomponent) — kø-logikk (funn 1-algoritmen over), kortvisning, knapper, fremdrift, live-region, feilhåndtering.
- `features/review/index.ts` (ny) — eksporter.
- `app/documents/[documentId]/repetisjon/page.tsx` (ny) — serverkomponent, samme innloggings-/eierskapssjekk som de andre materialsidene, pakker `ReviewSession` i egen `SourceViewProvider` (`title="Repetisjon"`).
- `app/documents/[documentId]/flashcards/page.tsx` (endret) — legg til "Start repetisjon"-knapp, skjult når listen er tom.
- `lib/supabase/database.types.ts` — regenereres etter migrasjon.

## Oppgaver og akseptanse

- [x] Migrasjon skrevet, kjørt mot dev, `database.types.ts` regenerert.
- [x] `markFlashcard` Server Action med riktig RLS/kolonne-grants, testet med
      isolasjonstester (bruker A kan ikke skrive/lese bruker B sine marks).
- [x] Kø-logikk (start-rekkefølge, bom-innsetting med fjern-før-sett-inn,
      fjerning ved "Kunne den", gjentatte bom på samme kort) dekket av rene
      enhetstester.
- [x] Repetisjonssiden viser forside/bakside, verifiseringsmerke + UX-DR4 på
      begge sider, fremdrift "X av Y kort igjen", live-region-kunngjøring.
- [x] Feilhåndtering ved mislykket `markFlashcard`: kortet blir stående,
      "Prøv igjen" fungerer, knappene `aria-disabled` under lagring.
- [x] Kildevisning fungerer fra repetisjonssiden identisk med de andre
      materialsidene (én chip per kort, `title="Repetisjon"`).
- [x] "Avslutt repetisjon" venter på pågående lagring, lagrer alt gjort så
      langt, og navigerer tilbake.
- [x] Tom-kø-melding og tomt-dokument-melding vises i sine respektive
      situasjoner.
- [x] Innloggings-/eierskapssjekk og 404 for `/repetisjon` dekket av tester.
- [x] DOM-tester (jsdom, Testing Library fra 2.6) for selve repetisjonsflyten.
- [x] Cascade-tester: sletting av dokument og regenerering av flashcards tar
      `flashcard_marks` med seg.
- [x] `tsc`, lint, build og hele testsuiten grønn.

## Implementasjonsnotater

- **Orkestrator (2026-11-16, før implementasjon):** migrasjonen `supabase/migrations/20261116194236_flashcard_marks.sql` er skrevet, kjørt mot dev (dry-run og push) og `lib/supabase/database.types.ts` er regenerert — ikke rør eller lag den på nytt. Avvik fra Kodekart: `insert` er gitt bare på kolonnene `(flashcard_id, user_id, mark)` (ikke hele tabellen), slik at `id`/`marked_at` virkelig aldri kan skrives av klienten, i tråd med kodekartets egen intensjon; `update` som spesifisert. Verifisert mot dev med to midlertidige studenter (slettet etterpå), via user-session-klienten og supabase-js `upsert(..., { onConflict: "flashcard_id" })`: insert og update virker, `marked_at` flytter seg ved update (trigger); å sende `marked_at` avvises allerede av rettighetene (42501); A på B sitt kort avvises med 23503 når B ikke har merke og 42501 når B har det (som Standardvalg beskriver); A leser bare egne merker; `delete` avvises (42501); sletting av kortet og av dokumentet tar merket med (cascade).
- **Orkestrator, tolkninger av tre uklarheter (utenfor frossen blokk):** (1) «Avslutt repetisjon» når den ventede lagringen feiler: siden blir stående og viser feilen med «Prøv igjen»; et nytt klikk på «Avslutt repetisjon» navigerer da bort. (2) Det festede elementet i kildevisningen er kortet slik det vises (forsiden, og baksiden hvis den er avslørt). (3) Se avviket om `insert`-rettigheter over.
- Dev-agent (2026-11-16): Implementert `features/review/` — `queue.ts` (ren kø-logikk: `initialQueue`, `afterKnew`, `afterMissed` med fjern-før-sett-inn på `min(5, gjenværende lengde)`, `afterMark`, `MISS_GAP = 5`), `mark-actions.ts` (Server Action `markFlashcard`: validerer uuid og merke, `getUser` på brukerens sesjon, `upsert({ flashcard_id, user_id, mark }, { onConflict: "flashcard_id" })`, aldri `marked_at`/`id`, `{ ok, data } | { ok, error }`, kaster aldri, JSON-logg med bare id-er), `queries.ts` (`listFlashcardMarks`, bare `flashcard_marks` for de gitte kortene), `load-review.ts` (`loadReview`: `getClaims` → `redirect("/auth/login")`, `getDocument` → `notFound()`, så `listFlashcards` uendret + merker), `messages.ts` (UI-tekster og trygge meldinger), `review-session.tsx` (klientkomponent) og `index.ts`; ny rute `app/documents/[documentId]/repetisjon/page.tsx` (AppHeader + Suspense som `MaterialShell`, egen `SourceViewProvider` med `title="Repetisjon"`); "Start repetisjon" øverst på flashcard-listesiden, skjult ved 0 kort; `EMPTY_FLASHCARDS` eksportert fra `features/generation/index.ts` slik at tomt-dokument-meldingen er den samme. Avvik/tolkninger: (1) To filer utover Kodekart — `queue.ts` (ren modul for enhetstester, etter oppdraget) og `load-review.ts` (guard + lesing ut av sidefilen, siden ingen eksisterende test rendrer sidekomponenter; `MaterialShell` sin guard har heller ingen egen test — derfor testes guard-logikken direkte, med `redirect`/`notFound` mocket til å kaste), pluss `messages.ts`. (2) Merkeknappene vises først etter "Vis baksiden" (AC: "Gitt et avslørt kort"); når baksiden vises, flyttes fokus til baksiden (`section aria-label="Bakside"`, `tabIndex=-1`) så fokus ikke går tapt når "Vis baksiden"-knappen forsvinner — spec sier ikke noe om fokus her. (3) Kortets overskrift er "Kort N" (N = kortets nummer i dokumentets rekkefølge, som `aria-label` på listesiden); når køen er tom får tom-kø-meldingen fokus. (4) Ny feilmelding når kortet er borte/ikke ditt (23503/42501): "Fant ikke kortet. Det kan ha blitt erstattet – last siden på nytt."; ellers "Noe gikk galt. Prøv igjen." / "Du må logge inn på nytt." (som i resten av appen); feilen vises med `role="alert"` (eksisterende mønster) i tillegg til den ene `aria-live="polite"`-regionen for fremdrift/bakside. (5) Tomt dokument: meldingen vises med "Avslutt repetisjon" (tilbake til listen), ingen kø. (6) Ingen "Tilbake til dokumentet"-lenke på repetisjonssiden, så "Avslutt repetisjon" er eneste utgang i appen og alltid venter på pågående lagring. Orkestratorens tolkning (1) og (2) er fulgt. Verifisering (PowerShell): `npx tsc --noEmit` exit 0; `npm run lint` exit 0; `npm run build` exit 0 (`/documents/[documentId]/repetisjon` som Partial Prerender); `npx vitest run` 43 filer / 785 tester grønne. Nye tester: `tests/unit/review-queue.test.ts` (14), `tests/unit/review-mark-action.test.ts` (9, mocket klient), `tests/unit/review-load.test.ts` (5, innlogging/404-guard), `tests/unit/review-session.test.tsx` (16, jsdom: flyt, fokus, live-region, `aria-disabled`, feil + "Prøv igjen", "Avslutt" venter, tom kø, tomt dokument, kildechip/kildevisning), `tests/isolation/review.test.ts` (11, mot dev med to nye testbrukere som slettes etterpå: eier insert/update via ekte `markFlashcard`, `marked_at` fra databasen, `marked_at`/`id`/delete avvist med 42501, ugyldig merke 23514, B kan ikke lese/skrive A sine merker via action eller rå tabell, anon nektet, kaskade ved `replace_material` og ved sletting av dokument). Første oppgave (migrasjon) er orkestratorens og er ikke krysset av her.
- Review-patch (2026-11-16): De to menneskelig godkjente endringene: (1) B1/E2 — `review-session.tsx` velger handling ut fra feilen (`failureKindOf` i `messages.ts`): kortet borte (`MESSAGE_CARD_NOT_FOUND`, 23503/42501) gir «Last siden på nytt», som gjør en full `window.location.reload()` (`reload-page.ts`) — ikke `router.refresh()`, fordi køen bygges én gang fra props (B4) og en refresh ville beholdt den gamle køen; utløpt sesjon (`MESSAGE_SESSION_GONE`) gir lenken «Logg inn på nytt» til `/auth/login`; alt annet beholder «Prøv igjen». Funn om utløpt sesjon: uten sesjon svarte proxyen også Server Action-POST-en med 307 til `/auth/login`; fetch fulgte den, og `/auth/login` svarte 200 `application/json` `{}` (målt med curl mot `next dev`), så Next-klienten (`server-action-reducer.js`, 16.4.2) avviste kallet med «An unexpected response was received from the server.» og brukeren fikk den generelle feilen — `MESSAGE_SESSION_GONE` var i praksis uoppnåelig. Endring: `lib/supabase/proxy.ts` svarer nå en POST med `Next-Action`-header uten sesjon med 401 `text/plain` og kroppen `session_expired` (`lib/supabase/session-expired.ts`); Next-klienten gjør det til `Error("session_expired")`, som `review-session.tsx` oversetter til `MESSAGE_SESSION_GONE`. Sider (GET) og POST uten headeren omdirigeres som før, og kallet blir fortsatt avvist (ingen action kjøres); verifisert med curl mot `next dev` og `next start` (401/`text/plain`/`session_expired` for action-POST, 307 for sidevisning) og i `tests/proxy/update-session.test.ts`. Ikke verifisert i en ekte nettleser. Andre Server Actions i appen får nå samme `Error("session_expired")` i stedet for den generelle feilen ved manglende sesjon; ingen av dem viser `error.message`. (2) E4 del 2 — lagringen kjøres mot et 20 s tidsavbrudd (`SAVE_TIMEOUT_MS`, `Promise.race`), som regnes som vanlig lagringsfeil med «Prøv igjen»; et sent svar ignoreres (nytt forsøk er en upsert). Øvrige rader: E1 (feilblokken blir stående mens «Prøv igjen» pågår, `aria-disabled` virker, fokus til handlingen etter gjentatt feil, `role="alert"` remountes), E3 (kildechip `inert` og klikk stoppes mens lagring pågår, `ItemSourceChip` uendret), E4 del 1 (`exitingRef`), E5 (live-region og «Avslutt» i fast posisjon), V1, V2 (`StartReviewLink` i `features/review/start-review-link.tsx`), V3 (`ReviewContent` flyttet til `repetisjon/review-content.tsx`), V4, V5, V6/(A) (`tests/security/review-structure.test.ts`), V8, V9, B6. B4 utsatt og B3/B5/B7/V7/V10 avvist, ikke rørt. Verifisering (PowerShell): `npx tsc --noEmit` exit 0; `npm run lint` exit 0; `npm run build` exit 0; `npx vitest run` 45 filer / 814 tester grønne (en første kjøring hadde 3 nettverksfeil mot dev i `tests/isolation/generation.test.ts`, «fetch failed»; filen alene og hele suiten på nytt var grønne).
- 2026-11-30, merknad fra Story 5.4: dokumentrepetisjonen hadde siden 2026-11-16 en feil som ble oppdaget under prod-verifiseringen av 5.4.
  - **Symptom:** etter en fullført runde ga «Start repetisjon» med klientnavigasjon samme ferdig-skjerm med 0 kort, og «Avslutt repetisjon» gjorde ingenting.
  - **Rotårsak:** `cacheComponents`/Activity bevarer klienttilstanden til tidligere besøkte ruter.
  - **Fiks:** i `features/review/review-session.tsx` (nøkkel `useRouter().bfcacheId` og nullstilling av avslutningsvernet når siden skjules), felles for dokument- og kursmodus. Se Implementasjonsnotater i `spec-5-4-repetisjon-for-et-helt-kurs.md`. Oppførselen i del 0–5 her er uendret.

## Spec Change Log

- 2026-11-16: Første utkast korrekturlest av dev-agenten (20 funn). Rettet:
  kø-algoritmens entydighet (fjern-før-sett-inn), upsert/kolonne-grants,
  frossen-blokkens omfang og `reason`-attributt, SourceViewProvider-tittel,
  chip-antall per kort, tomt-dokument-håndtering, feilhåndtering/
  dobbeltklikk/fokus, UX-DR4/`lang`/gjenbruk av `listFlashcards`, innloggings-
  /404-sjekk for den nye ruten, og testoppgaver. Se agentens funn 1–20 for
  full begrunnelse per punkt.
- 2026-11-16: Menneskelig godkjent etter review (B1/E2, E4 del 2): frossen
  Standardvalg "Lagringsfeil" (kortet borte → "Last siden på nytt", utløpt
  sesjon → lenke til innlogging) og "«Avslutt repetisjon» under en pågående
  lagring" (20 s tidsavbrudd på lagringen), samt I/O-rad 19, er justert med
  minimal ordlyd.

## Review Triage Log

Pass 1 (2026-11-16). B = blind hunter, E = edge-case hunter, V = verification gap. No high findings and no access-control defects. All three confirmed the two named risks: (A) the Partial Prerender shell of `/repetisjon` holds only `AppHeader` and the "Laster …" fallback; `params`, `createClient()` (cookies), `getClaims`→`redirect` and `getDocument`→`notFound` run per request inside `<Suspense>`, there is no `use cache`/`unstable_cache`/revalidate in `app/`, `features/` or `lib/`, and the proxy redirects anonymous requests first (as for `MaterialShell`, redirect/404 inside the streamed boundary answer HTTP 200 with client redirect/not-found UI). (B) `markFlashcard` maps both 23503 and 42501 to the same `MESSAGE_CARD_NOT_FOUND` (same log event too) and the UI renders `result.error` verbatim; covered by `review-mark-action.test.ts` (both codes) and `isolation/review.test.ts` (real action, card with and without a mark). Rows marked "human decision" would change a frozen Standardvalg.

| # | Finding | Verdict | Evidence | Route |
|---|---------|---------|----------|-------|
| B1/E2 | When the card is gone (flashcards regenerated, 23503/42501) or the session has expired, "Prøv igjen" can never succeed and the card cannot be skipped; the session is stuck until "Avslutt" or a reload. An expired session most likely shows the generic text (the proxy answers the action POST with a 307), not "Du må logge inn på nytt." | low/medium (UX) | `review-session.tsx:132-135,268-283`; frozen Standardvalg "kortet blir stående … «Prøv igjen»" and Never "Ikke hopp automatisk videre" | human decision (replace "Prøv igjen" with "Last siden på nytt" (`router.refresh()`) for the card-gone message and a login link for the session message; no auto-skip, so the Never-rule still holds) → human decision 2026-11-16: "Last siden på nytt" (full reload) for the card-gone message, login link for the session message, proxy answers an action call without a session with 401 so that path is reachable, fixed |
| E4 | A hung save keeps "Avslutt repetisjon" `aria-disabled` for ever (Server Actions have no client timeout); and `exiting` is state read from a closure, so two quick clicks can both pass and push twice | low | `review-session.tsx:147-160` | patch (use a ref for `exiting`); a timeout after which "Avslutt" leaves anyway is a human decision (frozen Standardvalg: navigation waits until the save is settled) → human decision 2026-11-16: 20 s client timeout on the save (counts as a failed save with "Prøv igjen"); exiting guarded by a ref, fixed |
| E1 | A keyboard user's focus is lost when "Prøv igjen" is pressed: `setFailure(null)` unmounts the focused button; after a repeated failure focus is not restored; `aria-disabled={saving}` on "Prøv igjen" is dead code | medium (a11y) | `review-session.tsx:124,268-283` | patch (keep the failure block mounted while retrying, or focus the alert/retry button after a repeated failure; test) → fixed |
| E3 | The source chip is clickable while a save is in flight: the view pins the old card while the queue moves on underneath; heading focus and the live region are inside the hidden subtree; focus return can target a removed node | low | `review-session.tsx:233,102-104` | patch (`aria-disabled` / block `open` on the chip while saving; test) → fixed |
| E5 | When the queue empties, the live region remounts in a new branch and focus moves to the same sentence: may be read twice or missed | low (a11y) | `review-session.tsx:140-142,189-198` | patch (render the live region in a stable position across branches; keep the announcement) → fixed |
| V1 | `marked_at` advancing on update is not really tested (`>=` passes if the update trigger were missing), so "last missed first" is unguarded | medium | `isolation/review.test.ts:152` | patch (wait ~1 s between marks and assert strictly greater) → fixed |
| V2 | "Start repetisjon" at the top, hidden at 0 cards, has no test | medium | `flashcards/page.tsx` change untested | patch (extract a testable render/helper; test present when cards > 0, absent at 0, link to `/documents/{id}/repetisjon`) → fixed |
| V3 | The page wiring is untested: the session test supplies its own `title="Repetisjon"` and `emptyText` literal (circular); nothing checks that `repetisjon/page.tsx` calls `loadReview`, passes `title="Repetisjon"` and `EMPTY_FLASHCARDS` | medium | `review-session.test.tsx:94-95,353,376` | patch (render `ReviewContent` with `loadReview`/`createClient` mocked; import `EMPTY_FLASHCARDS` instead of the literal) → fixed |
| (A) | Partial Prerender safety is structural only; nothing fails if someone adds `use cache` or moves user data out of the Suspense boundary | low (guard) | all three: safe today | patch (source-scan test: no `use cache`/`unstable_cache` under `app/documents/**` and `features/review/**`, and `repetisjon/page.tsx` calls `loadReview` inside a `Suspense`-wrapped component) → fixed |
| V4 | The update grant regressing to all columns would go unnoticed (the `marked_at` upsert test fails on the insert privilege first) | low/medium | `isolation/review.test.ts:177` | patch (owner `.update({ marked_at })` and `.update({ id })` expect 42501) → fixed |
| V5 | The proxy test does not cover `/documents/x/repetisjon` | low | `tests/proxy/update-session.test.ts:26` | patch (add the path to the `it.each`) → fixed |
| V6 | "Written only by features/review" (AD-11) is not structurally enforced | low | admin-import guard exists | patch (source scan: writes to `flashcard_marks` only under `features/review/`) → fixed |
| V8 | Double-click on "Prøv igjen" and a repeated "Avslutt" while waiting are untested | low | tests cover only the mark buttons | patch (deferred mock: two "Prøv igjen" clicks → 2 calls in total; two "Avslutt" clicks → one `push`) → fixed |
| V9 | Anon insert/upsert not tested (only anon select) | info | `revoke all` makes it low risk | patch (one anon insert expecting 42501) → fixed |
| B6 | The "Prøv igjen" test uses the card-gone message and then a successful retry, which cannot happen in practice | low (test) | `review-session.test.tsx:289-302` | patch (use the generic network/server error for the retry-succeeds case) → fixed |
| B4 | The queue is initialised once from props; if the RSC payload ever re-rendered with new cards (future revalidate/refresh), the queue would keep stale ids and show "Du har gått gjennom alle kortene" while cards remain | low (latent) | `review-session.tsx:69-74,100`; `markFlashcard` does not revalidate today | defer (key `ReviewSession` on the card ids when a refresh is introduced) → deferred (untouched) |
| B3 | `listFlashcardMarks` puts every card id into the PostgREST `in.(…)` query string | low | `queries.ts:19-22`; `flashcardRange` caps cards at 60 (~2.2 KB URL) | reject (bounded by the existing 60-card cap) → rejected (untouched) |
| B5 | Focus moves to "Kort N" on page load, past the header | low (a11y) | `review-session.tsx:102-104` | reject (frozen Standardvalg / I/O 3: focus on the card heading when a card is shown, including the first) → rejected (untouched) |
| B7 | `grant update (flashcard_id, …)` lets a user re-point their own mark at another of their own cards | info | FK + `with check` keep it inside the user's data; needed for the PostgREST upsert | reject (comment only) → rejected (untouched) |
| V7 | The live-region repeat scenario cannot occur in practice ("Baksiden vises." is always announced between two progress texts); the tests pin the mechanism | info | `review-session.test.tsx:174,201` | reject (keep the fix and tests as a guard) → rejected (untouched) |
| V10 | Any 42501 maps to "Fant ikke kortet…", which would also hide a future grant/RLS regression on the owner's own card | info | `mark-actions.ts:30,61` | reject (accepted in Standardvalg; the isolation tests would catch such a regression) → rejected (untouched) |

## Verifisering

*(manuell sjekkliste skrives etter implementasjon, samme mønster som 2.6)*
