# Designvurdering med Impeccable

**Dato:** 2026-12-10
**Verktøy:** Impeccable 4.13.7 (motor 0.1.41), kommandoene `critique` og `audit`, med detektoren `impeccable detect`
**Grunnlag:** commit `06fa86c`. Appen ble vurdert mot det planlagte designet i `.docs/planning-artifacts/ux-designs/ux-ai-study-buddy-2026-10-19/DESIGN.md` og `EXPERIENCE.md` og mot PRD-en.

> **Merknad.** Denne vurderingen ble gjort etter at implementasjonen var ferdig, etter anbefaling fra foreleser. Den var ikke en del av BMad-løpet og har ikke styrt noen av designvalgene underveis. Ingen kode er endret som følge av den. Funnene er sortert etter alvorlighet og merket A (liten og trygg) eller B (større eller risikabel, bør vente til etter fristen 15.12).

---

## 1. Metode og omfang

**Installasjon**
- Impeccable ble installert fra den offisielle kilden (GitHub `pbakaus/impeccable`, npm-pakken `impeccable` av samme vedlikeholder) med `npx impeccable@4.13.7 install -y --providers=claude --scope=project --no-hooks`.
- Det la til `.claude/skills/impeccable/` og `.claude/agents/impeccable-*.md`. Ingenting av dette er committet.
- Designkroken er ikke installert, og telemetri er slått av (`impeccable telemetry off`).

**Kontekst**
- Det ble ikke skrevet noen PRODUCT.md eller DESIGN.md i repoet, og `/impeccable document` ble ikke kjørt.
- En PRODUCT.md bygd på PRD-en, DESIGN.md og EXPERIENCE.md ble lagt i en scratch-mappe utenfor repoet og lest inn med `IMPECCABLE_CONTEXT_DIR`.
- DESIGN.md låser bevisst standard shadcn/ui: nøytral palett, starterens font (Geist), standard radier og ingen egen merkevare. Impeccables regel «the brief wins» ble fulgt, så «generisk uttrykk» eller «overbrukt font» regnes ikke som feil.

**Kjøremiljø**
- Lokal produksjonsbuild (`next build && next start`) mot DEV-databasen. Ingenting ble kjørt mot prod.
- Claude ble erstattet av den falske Anthropic-serveren fra e2e-testene, så det ble ikke gjort noen ekte modellkall.
- Testdataene er e2e-testenes `seedMobileUser` (syntetisk innhold).
- Testbrukeren ble slettet i `afterAll`. Bekreftet etterpå:
  - brukeren ga 404;
  - 0 lagringsobjekter;
  - en egen lesesjekk mot DEV viste 0 brukere på testdomenet.

**Innsamling**
- 88 helsideskjermbilder: 22 skjermer i fire varianter (1280 px lyst og mørkt, 360 px lyst og mørkt).
- Skjermene er:
  - landingsside og innlogging;
  - kursoversikt og kursside med svake punkter;
  - opplasting med behandlingsvarsel;
  - dokumentsiden, både ferdig og med fremdrift;
  - sammendrag, nøkkelbegreper, flashcards og spørsmål;
  - «Spør dokumentet», tom og med svar;
  - repetisjon, forside og bakside;
  - quiz med flervalg, tilbakemelding på feil svar, kortsvar og resultat;
  - panel for svakt punkt, kildevisning og 404.

**Detektor**
- `impeccable detect --cdp` ble kjørt på 66 innloggede sidetilstander: 22 skjermer, hver i 1280 lyst, 1280 mørkt og 360 lyst.
- `impeccable detect` ble i tillegg kjørt på 169 kildefiler i `app/`, `components/` og `features/`.

**Critique**
- Del A, designvurderingen, ble gjort av en isolert subagent som ikke så detektorresultatene.
- Del B, detektor- og nettleserbevis, ble gjort i hovedøkten.
- Funnene fra del A er kontrollert mot koden før de ble tatt med her.

**Audit**
- De fem tekniske dimensjonene ble vurdert mot kode, skjermbilder og eksisterende tester.

---

## 2. Resultat i korte trekk

| Vurdering | Poeng | Nivå |
|---|---|---|
| Critique (Nielsens 10 heuristikker, 0–4 hver) | **26/40** | Akseptabel (65 %) |
| Audit (5 tekniske dimensjoner, 0–4 hver) | **15/20** | God |

| Heuristikk | Poeng | | Audit-dimensjon | Poeng |
|---|---|---|---|---|
| 1 Synlig systemstatus | 3 | | Tilgjengelighet | 3 |
| 2 Samsvar med virkeligheten | 3 | | Ytelse | 3 (ikke målt, se 6) |
| 3 Brukerkontroll og frihet | 3 | | Tema (tokens, lyst/mørkt) | 3 |
| 4 Konsistens og standarder | 2 | | Responsivt | 3 |
| 5 Feilforebygging | 3 | | Implementasjonsintegritet | 3 |
| 6 Gjenkjenning fremfor hukommelse | 2 | | | |
| 7 Fleksibilitet og effektivitet | 3 | | | |
| 8 Estetikk og minimalisme | 2 | | | |
| 9 Feilhåndtering | 3 | | | |
| 10 Hjelp og dokumentasjon | 2 | | | |

**Antall funn:** 31, fordelt på 0 P0, 3 P1, 9 P2 og 19 P3.
- 16 er rene **A**.
- 11 er rene **B**.
- 4 har en liten A-del og en større B-del (D3, D5, D9 og D20).

To observasjoner til følger spesifikasjonen og krever ingen endring.

**Hovedinntrykk**
- Appen er tro mot det planlagte designet på elementnivå. Merkene, kildelenkene, tilbakemeldingsblokken og kildevisningen er gjennomført.
- På sidenivå er den mer generisk. Kurssiden og dokumentsiden viser ikke studieløpet tydelig, og den viktigste handlingen etter generering («Ta quiz») er nederst og minst.
- Ingen funn hindrer bruk (ingen P0).

---

## 3. Det som allerede er bra

1. **Tilbakemeldingen på svar følger DESIGN.md nøyaktig.**
   - Den har dempet bakgrunn, ikon og fet tekst for vurderingen, og tekstmarkørene «✓ Riktig svar» og «Ditt svar».
   - Forklaringen og kildelenken kommer under.
   - Den bruker verken grønt eller rødt.
   - Fokus flyttes til vurderingsoverskriften.
   - Den leses godt på 360 px og i mørkt tema.
2. **Verifiseringslaget er gjennomført.**
   - Statusfargene ligger som egne tokens i `app/globals.css`.
   - Grønt brukes bare på «Verifisert».
   - Status vises alltid med ikon og tekst, aldri bare med farge.
   - I lister som blander dokumenter står dokumentnavnet foran sidetallet («Kilde: <dokument>, s. N»).
3. **Temaet er rent.** Det finnes ingen hardkodede Tailwind-paletter eller hex-farger i komponentene. Mørkt tema er rent på alle skjermene som ble sjekket. Unntakene er de native radioknappene (D5) og dropsonen (D23).
4. **Tilgjengeligheten er systematisk.**
   - Detektoren fant ingen kontrastfeil på noen av de 66 skanningene.
   - Det automatiske axe-skannet (`tests/e2e/a11y.spec.ts`) dekker alle skjermer og åpne tilstander.
   - Ventetilstander bruker `aria-disabled`.
   - Dokumentsiden har én høflig `aria-live`-region.
   - Tastaturstøtten er på plass: tastene 1–4 og Ctrl+Enter i quizen, Esc i kildevisningen.
   - Snurreikonet bruker `motion-safe:`.
5. **Mobilbredde.** Svært lange kurs- og filnavn brytes riktig overalt på 360 px, og det er ingen vannrett overflyt. Dette er også låst av `mobile-layout.spec.ts`.
6. **Tekstene.** De følger den planlagte stemmen: «du»-form, ærlig og uten AI-hype. Eksempler er «Svaret bygger bare på teksten i dokumentet, med kilde.» og «Kunne den / Kunne den ikke».
7. **Sikre slettehandlinger.** Kontosletting krever at e-posten skrives inn. Sletting av kurs og dokumenter går gjennom en bekreftelsesdialog.
8. **Ytelsesgrunnlaget.** pdf.js lastes bare når kildevisningen åpnes (`next/dynamic`, `ssr: false`). Det er ingen tunge bilder og ingen dyre animasjoner.

---

## 4. Funn sortert etter alvorlighet

**Forklaring**
- **A** betyr liten og trygg: avstand, tekst eller farge innenfor eksisterende tokens, eller en CSS-klasse.
- **B** betyr større eller risikabel: struktur, oppførsel eller komponentbytte, eller noe som bryter en bevisst beslutning eller en låst test. B bør ikke gjøres før 15.12.
- **Testpåvirkning** gjelder særlig `tests/e2e/a11y.spec.ts`, `tests/e2e/mobile-layout.spec.ts` og kontrastvaktene i `tests/security/a11y-structure.test.ts`. Kontrastvaktene låser `--muted-foreground`, `.muted-surface`, de destruktive tokenene, `text-destructive-text` og fokusringen.

### P1, stor ulempe

**D1 · P1 · A · Kursnavnene i kursoversikten ser ikke ut som lenker**
- **Problem:** Navnet er eneste vei inn i kurset, men får bare understrek ved hover. De eneste synlige knappene i raden er «Endre navn» og «Slett». Mobil har ikke hover.
- **Tiltak:** Alltid understrek (`underline`), eller et chevron-ikon.
- **Filer:** `features/courses/components/course-list.tsx` (Link-klassen, cirka linje 21).
- **Tester:**
  - Ingen test låser klassen.
  - a11y.spec sin fokusringtest måler `box-shadow` og `outline`, ikke understrek, og påvirkes ikke.
  - mobile-layout påvirkes ikke.

**D2 · P1 · A · Filnavnene på kurssiden ser ikke ut som lenker**
- **Problem:** Samme sak som D1. Den eneste synlige knappen på dokumentkortet er «Slett», så en ny bruker ser ingen måte å åpne et dokument på.
- **Tiltak:** Alltid understrek, eller en `outline`-knapp «Åpne» ved siden av «Slett».
- **Filer:** `features/documents/components/document-list.tsx` (Link-klassen).
- **Tester:** Ingen test låser klassen. En ny «Åpne»-knapp gir et nytt element som mobile-layout ikke sjekker spesielt, men kjør mobile-layout for sikkerhets skyld.

**D3 · P1 · A (delvis) + B · Dokumentsiden har omvendt hierarki etter generering**
- **Problem:** Når jobben er ferdig, kommer «Fremdrift» først. Deretter følger skjemaet for ny generering, med fire åpne valggrupper og en full primærknapp «Lag på nytt». «Ta quiz», som er høydepunktet i Flow 1, er en liten knapp (`size="sm"`) helt nederst.
- **A-del:**
  - Fjern `size="sm"` fra «Ta quiz».
  - Gi «Lag på nytt» `variant="outline"`.
  - **Filer:** `features/quiz/start-quiz-button.tsx:68` og knappen i `features/generation/components/generation-form.tsx`.
  - **Tester:** Ingen test låser størrelse eller variant. Kontrastvaktene påvirkes ikke, siden outline bruker eksisterende tokens.
- **B-del:** Flytte «Studiemateriell» og «Ta quiz» opp under fullføringslinjen, og legge regenereringsskjemaet bak en utvidbar «Lag på nytt …». Begge deler endrer struktur i `app/documents/[documentId]/page.tsx`.

### P2, mindre ulempe som har en omvei

**D4 · P2 · B · Du kan ikke redigere et element mens kilden er åpen, og heller ikke i repetisjon**
- **Problem:** Høydepunktet i UJ-2 er å lese siden og så trykke «Rediger». Det går ikke mens siden vises. Brukeren må lukke visningen, finne elementet igjen og deretter redigere.
- **Filer:** Den festede kopien i `summary-list.tsx`, nøkkelbegrep- og flashcardlistene, og `review-session.tsx`.
- **Hvorfor B:** Endrer oppførsel og komponenter.

**D5 · P2 · A (midlertidig) / B (full) · To typer radioknapper i samme skjema**
- **Problem:**
  - «Hvilken type?» bruker shadcn sin RadioGroup.
  - «Detaljnivå» og «Språk på studiemateriellet» bruker native `<input type="radio">`, som tegnes med nettleserens blå aksentfarge i både lyst og mørkt tema.
  - Det er en farge utenfor tokenene, og DESIGN.md sier at RadioGroup skal brukes uendret.
- **A (midlertidig):** `accent-primary` på de to native inputene.
  - **Filer:** `features/generation/components/generation-form.tsx` (cirka linje 181 og 201).
  - **Tester:** `tests/unit/regenerate-form.test.tsx` finner radioknappene etter rolle og navn, og det påvirkes ikke av en CSS-klasse. axe sjekker ikke kontrast på andre elementer enn tekst. Kontrastvaktene påvirkes ikke.
- **B (full):** Bytte til RadioGroup. Det er et komponentbytte med nye tastaturmønstre.

**D6 · P2 · A · Innholdet i «Spør dokumentet» står ikke på linje med overskriften (1280 px)**
- **Problem:** `mx-auto max-w-3xl` inne i en `max-w-5xl`-seksjon plasserer intro, samtale og skjema på x≈256, mens tilbakelenken og h1 står på x≈144. På desktop ser siden skjev ut.
- **Tiltak:** Fjern `mx-auto` og behold `max-w-3xl` venstrejustert.
- **Filer:** `features/qa/components/qa-session.tsx:174`.
- **Tester:** Ingen test låser klassen. På 360 px er `max-w-3xl` uten virkning, så mobile-layout påvirkes ikke. `tests/e2e/qa.spec.ts` tester oppførsel, ikke plassering.

**D7 · P2 · A · Tre primærknapper konkurrerer på kurssiden**
- **Problem:** «Last opp» og «Start repetisjon» er fylte primærknapper på hver sin rad. «Øv på svake punkter» er en mindre fylt knapp under dem. Ingenting skiller seg ut som hovedhandlingen.
- **Tiltak:** Legg handlingene i én rad (`flex flex-wrap gap-2`), og gi «Last opp» `variant="outline"`.
- **Filer:** `app/courses/[courseId]/page.tsx` (cirka linje 74–77), `features/review/start-review-link.tsx` og `features/quiz/start-weak-points-quiz-button.tsx`.
- **Tester:**
  - **a11y.spec** har en test som krever at lenken «Last opp» beholder hjørneradius 6px når den får tastaturfokus. `outline` beholder `rounded-md` (6px), så testen skal fortsatt gå gjennom, men kjør den.
  - **mobile-layout** sjekker at alt holder seg innenfor 360 px. `flex-wrap` gjør det.

**D8 · P2 · B · Ingen synlig vei ut av en quiz**
- **Problem:** Det finnes ingen tilbakelenke eller «Avslutt quiz», mens repetisjonen har «Avslutt repetisjon». Brukeren får heller ikke vite at hvert svar allerede er lagret.
- **Hvorfor B:** Mange enhetstester søker etter lenker med navnet «Tilbake til …» (quiz-page, quiz-session, quiz-short-answer-session og weak-points-quiz). En ekstra lenke med samme navn på resultatskjermen kan gi brudd på entydighet i `getByRole`. Det er en liten endring med usikker testflate.

**D9 · P2 · A · Resultatskjermen er en flat avslutning**
- **Problem:** Skjermen viser bare «3 av 5» og «Quizen er ferdig.». Trenden for svake punkter vises først fra andre forsøk, og ingenting sier hva brukeren bør øve mer på.
- **A:** Én tekstlinje fra en verdi skjermen allerede har (`weakPointCountAfter`), for eksempel «Du har nå 3 svake punkter i kurset.».
  - **Filer:** `features/quiz/quiz-session.tsx` (resultatskjermen, cirka linje 550–580).
  - **Tester:** `quiz-session.test.tsx` og `weak-points-quiz.test.tsx` sjekker tekstene på resultatskjermen. En ny linje bryter dem ikke så lenge eksisterende tekster står, men kjør `npm test`. a11y og mobile-layout påvirkes ikke.
- **B:** Liste opp spørsmålene brukeren svarte feil på, med kildelenker.

**D10 · P2 · A (med forbehold) · Merket klemmer teksten på 360 px**
- **Problem:** Merkekolonnen står ved siden av innholdet i alle kort, så teksten får omtrent 180 px. Sammendragspunkter går over fem linjer og quizspørsmål over fire.
- **Tiltak:** Under `sm` legges merket på egen linje (`flex-col-reverse` med merket `self-end`, og `sm:flex-row` fra `sm` og opp).
- **Filer:** Omtrent fem steder, blant annet `features/generation/components/summary-list.tsx:107`, nøkkelbegrep- og flashcardlistene, `question-list.tsx:34` og `features/quiz/quiz-session.tsx:699`.
- **Tester:**
  - **mobile-layout.spec** måler at kortene holder seg innenfor skjermen, i alle tre motorer. Den må kjøres.
  - **a11y.spec på 360 px** påvirkes ikke av rekkefølgen, siden DOM-rekkefølgen er uendret med `flex-col-reverse`.
- **Forbehold:** Endringen gjelder flere filer. Gjør den bare hvis det er tid til en full e2e-runde.

**D11 · P2 · B · «Slett kontoen» ligger fast i toppmenyen**
- **Problem:** En handling som ikke kan angres, står i hovednavigasjonen med samme vekt som «Logg ut». Den er sikret med en dialog der e-posten må skrives inn, så funnet er P2.
- **Hvorfor B:** Flytting til en kontomeny endrer komponentene. a11y.spec og mobile-layout åpner dialogen fra `header:visible`, så begge måtte endres.

**D12 · P2 · B · «Ikke sjekket» uten forklaring når kvalitetssjekken ikke ble kjørt**
- **Problem:**
  - Når kvalitetssjekken ikke er kjørt (eldre jobb, feil før sjekken, eller språksperren), viser hvert element et nøytralt merke uten forklaring.
  - Fullføringslinjen sier heller ingenting.
  - Det er et stille hull i appens viktigste løfte om tillit.
- **Tiltak:** Når `grounding` mangler i `steps_done`, legges én setning til fullføringslinjen.
- **Hvorfor B:** Endringen er liten, men den berører logikk i `features/generation/steps.ts`.
  - `completionText` er låst med eksakte tekster i `tests/unit/generation-steps.test.ts` (linje 374, 384 og 408).
  - Den gjelder dessuten FR-15, som nettopp ble verifisert.
  - Den er den beste kandidaten for rett etter fristen.

### P3, finpuss

**D13 · P3 · A · Detektoren: ett ord alene på siste linje («straggler»), 6 tilfeller**
- **Hvor:** Flashcards og «Spør dokumentet» på 360 px, og panelet for svakt punkt på 1280 px.
- **Tiltak:** `text-wrap: pretty` på brødtekst, i `@layer base` (`p { text-wrap: pretty }`) eller som `text-pretty`. Tailwind 3.4.19 har klassen.
- **Filer:** `app/globals.css`.
- **Tester:**
  - **a11y-structure** leser `globals.css`, men sjekker bare tokenverdiene, så en ny regel bryter ingen av kontrastvaktene.
  - **mobile-layout** måler bredder, ikke linjebryting.

**D14 · P3 · A · Leseflatene på «Spør dokumentet» og i kildevisningen er smalere enn resten**
- **Problem:** Disse bruker `max-w-3xl`, mens materiallister, quiz og repetisjon bruker `max-w-5xl` (se D15). Dette henger sammen med D6.
- **Tiltak:** Retting av D6 er nok foreløpig.

**D15 · P3 · B · Leseflatene er bredere enn DESIGN.md sier**
- **Problem:** Materiallister, quiz og repetisjon går over `max-w-5xl` (linjer på omtrent 990 px), mens DESIGN.md sier `max-w-3xl` for leseflater.
- **Hvorfor B:**
  - `tests/security/weak-points-structure.test.ts:127` og `tests/unit/weak-points-list.test.tsx:455–475` låser `max-w-5xl`.
  - Kildevisningen (spec 2.6, beslutning 7) er bygd rundt `MaterialShell` sin bredde.
  - mobile-layout har en desktopsjekk (1400 px) av at kildelenken står på én linje.

**D16 · P3 · A · Ulik størrelse på primærknapper**
- **Problem:** På resultatskjermen er primærknappen «Øv på svake punkter» (`sm`) mindre enn sekundærknappen «Tilbake til kurset».
- **Tiltak:** Fjern `size="sm"`.
- **Filer:** `features/quiz/start-weak-points-quiz-button.tsx:54` og `:98`. Se også D3 for `start-quiz-button.tsx:68`.
- **Tester:** Ingen låser størrelsen. På 360 px blir knappene 36 px høye i stedet for 32, som er innenfor rammen i mobile-layout.

**D17 · P3 · A · Toppmenyen er trang på 360 px**
- **Problem:** Logoen brytes til «AI Study / Buddy», og «Logg ut» har standard størrelse mens «Slett kontoen» er `sm`.
- **Tiltak:** `size="sm"` på «Logg ut».
- **Filer:** `components/logout-button.tsx` og `components/app-header.tsx`.
- **Tester:** mobile-layout sjekker at toppmenyen får plass på 360 px. Ikke legg til `whitespace-nowrap` på logoen uten å kjøre mobile-layout, fordi det kan gi vannrett overflyt.

**D18 · P3 · B · Det ferdige quiztrinnet mangler «Åpne»-lenke**
- **Problem:** EXPERIENCE.md sier at hvert ferdig trinn skal ha en «Åpne»-lenke, men quiztrinnet har ingen.
- **Hvorfor B:** Dette er bevisst låst. `tests/unit/generation-steps.test.ts:332–342` krever at `stepHref(…, "quiz")` er `null`, og `STEP_ROUTES` har ikke quiz.

**D19 · P3 · B · Dobbel navigasjon på dokumentsiden**
- **Problem:** «Åpne»-lenkene under Fremdrift og «Studiemateriell»-listen går til de samme sidene, og den ferdige fremdriftslisten blir stående.
- **Hvorfor B:** Endrer oppførsel og henger sammen med D3 sin B-del.

**D20 · P3 · A (landingsside) / B (skjemaetikett) · Tekst som avviker fra begrepslisten eller er uklar**
- **Landingssiden (A):** Bruker «oppsummeringer, flashcards», mens begrepslisten sier «sammendrag» og «kort».
  - **Filer:** `app/page.tsx:19` og beskrivelsen i `app/layout.tsx`.
  - **Tester:** a11y.spec og mobile-layout venter bare på h1 «AI Study Buddy», som ikke endres.
- **Skjemaetiketten (B):** «Hvilken type?» er uklar.
  - Den er låst med eksakt tekst i `tests/unit/regenerate-form.test.tsx` (5 steder), så testen må oppdateres.
  - «punkter per del» i `generation-form.tsx` forklarer aldri hva «del» er.

**D21 · P3 · A · Vurderingen i panelet for svakt punkt mangler ikon**
- **Problem:** «Siste svar: Feil» er bare tekst, mens quizen bruker ikon og fet tekst.
- **Tiltak:** Gjenbruk quizens ikoner, med `aria-hidden`.
- **Filer:** `features/weak-points/components/weak-point-detail-sheet.tsx` (cirka linje 187–191).
- **Tester:** `tests/unit/weak-points-list.test.tsx:671` sjekker den normaliserte teksten «Siste svar: Riktig». Et ikon med `aria-hidden` endrer ikke teksten. a11y.spec skanner panelet, men et dekorativt ikon gir ingen brudd.

**D22 · P3 · B · Spørsmålslisten har ingen kildelenker**
- **Problem:** Dette er en bevisst beslutning i spec 4, men EXPERIENCE.md sier at hvert element skal ha kildelenke.
- **Hvorfor B:** Krever endring i spørringen.

**D23 · P3 · A · Kanten på dropsonen er nesten usynlig, særlig i mørkt tema**
- **Problem:** Den stiplede kanten har bare omtrent 1,2–1,3:1 mot bakgrunnen, og teksten «Eller dra filene hit» står under boksen.
- **Tiltak:** `border-foreground/25` eller `border-2`, som er eksisterende tokens, og teksten flyttes inn i kortet.
- **Filer:** `features/documents/components/upload-area.tsx` (cirka linje 151–153 og 208–210).
- **Tester:**
  - **Kontrastvaktene** dekker ikke kanter.
  - **axe** sjekker ikke kontrast på andre elementer enn tekst.
  - **Hvis teksten flyttes inn på `bg-muted`** (tilstanden når en fil dras over sonen), må den ikke være `text-muted-foreground`. a11y-structure forbyr den kombinasjonen i samme klassestreng.

**D24 · P3 · A · Tilbakelenker og «Om databehandling» ser ut som brødtekst**
- **Problem:** Lenkene har ingen understrek eller pil før hover.
- **Tiltak:** Et `ChevronLeft`-ikon, eller alltid understrek.
- **Filer:**
  - `app/courses/[courseId]/page.tsx:102`
  - `app/courses/[courseId]/upload/page.tsx`
  - `app/documents/[documentId]/page.tsx`
  - `app/documents/[documentId]/material-shell.tsx:48`
  - lenken i behandlingsdialogen
- **Tester:** Lenkenavnene «Tilbake til …» brukes i mange tester. Et ikon med `aria-hidden` endrer ikke navnet. Fokusringtesten i a11y.spec gjelder logolenken og påvirkes ikke.

**D25 · P3 · A · Tastaturhint vises på mobil**
- **Problem:** Hintene om tastene 1–4 og Ctrl+Enter vises på 360 px, der de ikke gjelder.
- **Tiltak:** `hidden sm:block`.
- **Filer:** `features/quiz/quiz-session.tsx` (hintlinjene, cirka linje 734 og 774).
- **Tester:**
  - **quiz-structure** sjekker hvor tastehåndteringen ligger, ikke hintteksten.
  - **Enhetstestene** kjører i jsdom og ser fortsatt teksten.
  - **mobile-layout og a11y** får ett element mindre på 360 px.
- **Ulempe:** Et nettbrett med tastatur under `sm` mister hintet.

**D26 · P3 · A · «Lukk» havner alene på egen rad i toppen av kildevisningen (1280 px)**
- **Tiltak:** `ml-auto` på «Lukk», mindre mellomrom og `size="sm"` på «Åpne i ny fane».
- **Filer:** `features/material/components/source-view.tsx` (cirka linje 464).
- **Tester:** `tests/unit/source-view.test.tsx` finner knappene etter navn. a11y.spec skanner kildevisningen, og mobile-layout sjekker at Sheet fyller 360 px. Begge påvirkes ikke av klassene.

**D27 · P3 · B · Ett klikk regenererer alt**
- **Problem:** «Alt» er forhåndsvalgt, og «Lag på nytt» erstatter alt materiale uten bekreftelse, med mindre noe er redigert. Det følger spesifikasjonen, men er risikabelt.
- **Hvorfor B:** Endrer oppførsel.

**D28 · P3 · B · Innloggingssiden og 404-siden har ingen toppmeny**
- **Problem:** Det er ingen vei tilbake til landingssiden og ingen temavelger.
- **Hvorfor B:** Endrer layout på tvers av sider.

**D29 · P3 · A · Sammendragskortene har annen innvendig avstand**
- **Problem:** Sammendragskortene bruker `p-3`, mens de andre elementkortene bruker `p-4` (`itemCardClass`).
- **Filer:** `features/generation/components/summary-list.tsx:57`.
- **Tester:** `tests/unit/material-display.test.ts` sjekker `itemCardClass` (`border-l-4` og så videre), ikke `p-3`. mobile-layout og a11y påvirkes ikke.

**D30 · P3 · B · Trykkflater på 32–36 px**
- **Problem:** shadcn-knappene er 32 px (`sm`) og 36 px (standard). Det oppfyller WCAG 2.1 AA-kravet om minst 24 px, men er under anbefalingen på 44 px.
- **Hvorfor B:** DESIGN.md sier at shadcn-standardene er kontrakten. Å endre knappestørrelsene globalt ville bryte med den og berøre alle skjermer.

**D31 · P3 · A · Temavelgeren er bare et ikon**
- **Problem:** Den har `aria-label="Velg fargetema"`, men ingen synlig tekst. En ny bruker skjønner ikke uten videre hva laptopikonet gjør.
- **Tiltak:** Et `title`-attributt, eller en synlig etikett fra `sm` og opp.
- **Filer:** `components/theme-switcher.tsx`.
- **Tester:** Ingen.

### Følger spesifikasjonen, ingen endring

- **Doble merker på baksiden av repetisjonskortet.** Det vises ett «Ikke sjekket» per side. EXPERIENCE.md sier at merket skal vises på begge sider av kortet, så dette er riktig etter planen.
- **PDF-teksten på 360 px er bitteliten.** Det er slik siden skaleres til panelbredden, og «Vis som tekst» er den planlagte veien (EXPERIENCE.md, Accessibility Floor). Det kunne vært nyttig å foreslå «Vis som tekst» på mobil, men det er en B-endring.

---

## 5. Detektorresultater og falske positiver

**Kildeskann**
- 169 filer, 0 funn.
- På `.tsx` kjører bare regex-reglene, så resultatet er en undertelling. Det er ikke det samme som at koden er feilfri.

**Skann av innloggede sider via CDP**
- 66 skanninger, med 34 funn fordelt på 4 regler.
- Ingen kontrastfunn og ingen funn i mørkt tema som ikke også fantes i lyst.

| Regel | Antall | Vurdering |
|---|---|---|
| `overused-font` (Geist) | 24 | **Falsk positiv i dette prosjektet.** DESIGN.md låser starterens font. |
| `straggler` | 6 | **Ekte, P3.** Se D13. |
| `tiny-text` | 3 | **Falsk positiv.** Funnet gjelder pdf.js sitt gjennomsiktige tekstlag over sidebildet (`.textLayer span`), som skaleres med siden. Det er ikke synlig tekst. |
| `nested-cards` | 1 | **Nesten falsk positiv.** Svaralternativene i quizen er rammede, klikkbare rader inne i spørsmålskortet. Det er et vanlig mønster for radioknapper, med store trykkflater. Ingen endring anbefales. |

Ingen av funnene i designvurderingen ble fanget av detektoren. Funnene om hierarki, lenker og tekst krever skjønn, mens detektoren bare fanger mekaniske mønstre.

---

## 6. Begrensninger

- **Verifiseringsfargene ble ikke vist i skjermbildene.** Alle genererte elementer i testdataene har statusen «Ikke sjekket». Bare svaret i «Spør dokumentet» viser «Verifisert». Den gule «Ikke verifisert»-tilstanden og «Sjekkes» ble derfor kontrollert bare i kode (`verification-badge.tsx`, `unverified-reason.tsx` og tokenene i `globals.css`). Der stemmer de med DESIGN.md, og kontrasten er låst av eksisterende tester.
- **Ikke fanget visuelt:** behandlingsdialogen ved første opplasting, feiltilstander og et svar som er under innsending. Testbrukeren hadde allerede kvittert ut behandlingsvarselet, så opplastingssiden ble fanget med lenken «Om databehandling» synlig.
- **Tilbakemeldingen på kortsvar** dukket ikke opp innen 60 s med den falske serveren, så den ble ikke tatt bilde av. Den bruker samme komponent som flervalgstilbakemeldingen, som er vurdert.
- **Ytelsen er ikke målt** (ingen Lighthouse eller måling av bundle-størrelse). Poengsummen bygger på en kodegjennomgang.
- **Skjermbildene er tatt i headless Edge.** Dette er ikke testet på en fysisk telefon eller med en ekte skjermleser.
- **Poengsummen i critique er skjønn fra én vurdering.** Den egner seg til å sammenligne med en senere kjøring, ikke som en absolutt karakter.

---

## 7. Anbefaling før fristen 15.12

**Ingenting må rettes.** Det er ingen P0-funn, og axe-skannet, mobiltesten og kontrastvaktene er grønne.

**Hvis det er tid, er dette den tryggeste pakken med A-funn:**
- D1 og D2 (lenkene ser ut som lenker)
- D3 A-del («Ta quiz» i full størrelse, «Lag på nytt» som outline)
- D6 (justeringen i «Spør dokumentet»)
- D13 (`text-pretty`)
- D16, D21, D24 og D29

Ingen av disse berører kontrastvaktene eller endrer DOM-strukturen som mobile-layout og a11y sjekker.

**Krav etter en eventuell endring:** full verifisering (`npx tsc --noEmit; npm run lint; npm test; npm run test:e2e`).

**Vent med:**
- **D7 og D10:** A, men de berører filer som e2e-testene sjekker. Kjør hele e2e-pakken først.
- **Alle B-funn.** D12 (forklaring på «Ikke sjekket») og D3 sin B-del (dokumentsiden som studienav) er de mest verdifulle etter fristen.

---

## 8. Oppfølging 2026-12-10

Den trygge A-pakken fra avsnitt 7 ble rettet samme dag på branchen `polering-impeccable-a` (poleringsrunde 3). Det gjelder ni funn, og ingen B-funn:

| Funn | Hva som ble gjort | Filer |
|---|---|---|
| D1 | Kursnavnene har alltid understrek | `features/courses/components/course-list.tsx` |
| D2 | Filnavnene har alltid understrek (ingen ny «Åpne»-knapp) | `features/documents/components/document-list.tsx` |
| D3, bare A-delen | «Ta quiz» har standard størrelse. «Lag på nytt» er `variant="outline"`, mens «Lag studiemateriell» ved første generering fortsatt er primærknapp. Ingen elementer er flyttet. | `features/quiz/start-quiz-button.tsx`, `features/generation/components/generation-form.tsx` |
| D6 | `mx-auto` er fjernet, og `max-w-3xl` er beholdt | `features/qa/components/qa-session.tsx` |
| D13 | `text-wrap: pretty` på `p` i `@layer base`. Ingen tokenverdier er endret. | `app/globals.css` |
| D16 | `size="sm"` er fjernet begge steder | `features/quiz/start-weak-points-quiz-button.tsx` |
| D21 | Et ikon står foran vurderingen (Check, CircleMinus og X, de samme lucide-ikonene som i quizen) med `aria-hidden` | `features/weak-points/components/weak-point-detail-sheet.tsx` |
| D24 | Tilbakelenkene har et `ChevronLeft`-ikon med `aria-hidden`, og lenkenavnene er uendret. «Om databehandling» har alltid understrek. | `app/courses/[courseId]/page.tsx`, `app/courses/[courseId]/upload/page.tsx`, `app/documents/[documentId]/page.tsx`, `app/documents/[documentId]/material-shell.tsx`, `features/account/components/notice-dialog.tsx` |
| D29 | Sammendragskortene bruker `p-4` i stedet for `p-3` | `features/generation/components/summary-list.tsx` |

**To valg underveis**
- **D24, «Om databehandling»:** Lenken fikk understrek i stedet for `ChevronLeft`. Den åpner en dialog og fører ikke tilbake, så en venstrepil ville gitt feil signal. Understrek er alternativet som står i D24.
- **D21, ikonene:** Ikonkoblingen er gjentatt i `weak-point-detail-sheet.tsx` i stedet for å importeres fra `features/quiz`. Det er fordi `features/quiz/index.ts` også eksporterer serverkode, og quizfilene skal ikke importeres direkte på tvers av features.

DESIGN.md (standard shadcn) gjelder uendret.

**Kjente forbedringspunkter.** Alle andre funn står igjen som kjente forbedringspunkter: D3 sin B-del, D4, D5, D7–D12, D14, D15, D17–D20, D22, D23, D25–D28, D30 og D31. B-funnene er ført i `deferred-work.md`, og D12 og D3 sin B-del er de viktigste etter fristen.
