---
spec: spec-7-2-bedre-tilgjengelighet
stories: ["7.2 Bedre tilgjengelighet"]
epic: 7
status: done
baseline_commit: '9593bc5'
version: v1
frs: []
nfrs: [NFR6]
ads: []
ux: [UX-DR19]
---

# Story 7.2 — Bedre tilgjengelighet

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## 1. Formål og omfang

Som student som bruker tastatur eller skjermleser vil jeg at alle skjermer fungerer godt for meg, slik at jeg kan studere på like vilkår.

**Omfang (AC-grunnlaget fra epics.md, Story 7.2):**
- **Automatisk sjekk:** en axe-sjekk i Playwright mot alle skjermer gir ingen brudd på WCAG 2.1 AA (NFR6).
- **Manuell sjekk:** kjerneflytene (opplasting, repetisjon, quiz og kildevisning) testes for hånd med skjermleser (NVDA eller VoiceOver) og med bare tastatur. Fokusrekkefølge, kunngjøringer (én live-region, quiz-tilbakemelding via fokus) og etiketter skal virke slik Accessibility Floor i `EXPERIENCE.md` beskriver. Funn rettes eller føres inn (UX-DR19).

**Fakta fra kartleggingen (2026-12-02, mot dev, Chromium):**
- **axe-core 4.14** med reglene `wcag2a`, `wcag2aa`, `wcag21a` og `wcag21aa`.
  - 84 skanninger: alle 16 ruter (dokumentsiden i tre tilstander, dokumentquizen åpen og ferdig) og de viktigste åpne tilstandene (fire dialoger, rediger element, panelet for svake punkter, kildevisningen, baksiden av et repetisjonskort, Q&A med svar og quiz-tilbakemelding).
  - Hver ble skannet i lyst og mørkt tema ved 1280 px, og i lyst tema ved 360 px.
- **Ett WCAG-brudd** (`color-contrast`, serious, 1.4.3), bare i lyst tema: `text-muted-foreground` (#737373) på `bg-muted` (#f5f5f5) gir **4,34:1**, under kravet på 4,5:1.
  - Q&A-boblen (`features/qa/components/qa-session.tsx:172-173`, «Du»).
  - Quiz-tilbakemeldingen (`features/quiz/quiz-session.tsx:909`, kortet med `bg-muted`: «Kilde: …» og annen dempet tekst inne i kortet).
  - Mørkt tema består. `text-muted-foreground` på hvit bakgrunn gir 4,74:1 og består.
- **Tre best-practice-funn** (ikke WCAG) på `/auth/login` og `/auth/sign-up`: ingen `<main>` (`landmark-one-main`), ingen `<h1>` (`page-has-heading-one`), og innhold utenfor landemerker (`region`). Titlene «Logg inn» og «Registrer deg» er `CardTitle`, som rendres som `<div>`.
- **12 kontrastsjekker axe ikke kunne avgjøre** («incomplete», bakgrunnen ble ikke funnet fordi overlegget eller animasjonen lå over). De gjelder dialoger, panelet for svake punkter og kildevisningen. Teksten er `text-muted-foreground` på hvit bakgrunn (4,74:1). Dette er ikke påviste brudd.
- **Tastaturgjennomgangen** (skriptet):
  - Ingen fokusfeller; de modale dialogene fanger fokus med vilje.
  - Esc lukker dialoger, paneler og kildevisningen, og fokus går tilbake til knappen som åpnet dem.
  - Quiz, repetisjon og kildevisning flytter fokus slik spec-ene for 2.6, 3.1 og 3.2 sier.
  - **Fokusringene:** knapper og felt har `focus-visible:ring-1 ring-ring` (1 px ring); deres `outline` er gjennomsiktig (`outline-none` i Tailwind 3). Lenker uten `Button` har bare nettleserens standard-outline (`1px auto`).
  - Panelet for svake punkter (`weak-point-detail-sheet.tsx`) legger første fokus på «Lukk», mens kildevisningen fokuserer overskriften «Side N av M».

**Ingen migrasjon, ingen ny rute og ingen ny tekst for brukeren.** Rutetallet forblir 16.

## 2. Beslutninger

**Beslutning 1 (menneskelig, Q1; kontrast lokalt):** kontrastbruddet rettes bare der `bg-muted` faktisk brukes som bakgrunn for dempet tekst: Q&A-boblen og quiz-tilbakemeldingen. I tillegg får `cancelButton` i `components/ui/sonner.tsx` `text-foreground` i stedet for `text-muted-foreground` (U1), et latent problem siden appen ikke bruker avbryt-knapper i toastene i dag. `--muted-foreground` endres **ikke** globalt.

**Beslutning 2 (menneskelig, Q2; ingen hopp-lenke):** det legges ikke til noen «Hopp til hovedinnhold»-lenke. WCAG 2.4.1 er oppfylt gjennom landemerker og overskrifter, og headeren har bare fire tab-stopp.

**Beslutning 3 (menneskelig, Q3; manuell skjermlesertest):** brukeren kjører sjekklisten i 5.6 selv, med NVDA på Windows og VoiceOver på iPhone. Resultatet, rettet eller kjent begrensning per punkt, føres i spec-ens Verifisering-seksjon.

**Beslutning 4 (menneskelig, Q4; motor):** den permanente axe-testen kjører bare i Chromium.

**Beslutning 5 (menneskelig; hva testen feiler på):**
- Den permanente axe-testen feiler bare på faktiske WCAG 2.1 AA-brudd (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`), ikke på best-practice-reglene.
- De tre best-practice-funnene på `/auth/login` og `/auth/sign-up` rettes likevel: titlene blir ekte `<h1>`, og sidene legges i `<main>`.

**Beslutning 6 (menneskelig; fokusring på lenker):** lenker får samme 1 px-ring som knappene (`ring-1 ring-ring`), slik at alle tab-stopp har samme indikator. Knapper og felt endres ikke (U2).

**Beslutning 7 (menneskelig; første fokus i panelet for svake punkter):** når panelet åpnes, går fokus til overskriften (`SheetTitle`, «tabIndex={-1}»), som i kildevisningen. Det erstatter fokus på «Lukk».

## 3. Avvik fra AC-ens ordlyd

- **«Every screen»** tolkes som alle 16 ruter (én per `app/**/page.tsx`), `not-found`-siden og de åpne tilstandene i 5.4. `app/courses/error.tsx` (rutens feilside) og toastene skannes ikke (U4, godtatt; se del 8).
- **«Tested by hand with a screen reader»** gjøres av brukeren, ikke av orkestratoren (Beslutning 3).

## 4. Akseptansekriterier (Gherkin)

```gherkin
Gitt hver av de 16 rutene, not-found-siden og de åpne tilstandene i 5.4, med en innlogget testbruker med seedet innhold
Når den permanente axe-testen (Chromium) kjører med reglene wcag2a, wcag2aa, wcag21a og wcag21aa, i lyst og mørkt tema ved 1280 px og i lyst tema ved 360 px
Så finnes det ingen brudd (NFR6)
Og testen dekker én rute per app/**/page.tsx, sjekket av en strukturtest

Gitt Q&A-boblen og quiz-tilbakemeldingen i lyst tema
Når den dempede teksten («Du», «Kilde: …» og annen dempet tekst i kortet) vises på bg-muted
Så er kontrasten minst 4,5:1, og --muted-foreground er uendret ellers i appen (Beslutning 1)

Gitt /auth/login og /auth/sign-up
Når siden vises
Så ligger innholdet i <main>, og «Logg inn» eller «Registrer deg» er en <h1> (Beslutning 5)

Gitt en lenke som får fokus med tastaturet
Når fokusringen vises
Så er den den samme 1 px-ringen som knappenes (Beslutning 6)

Gitt panelet for svake punkter
Når det åpnes
Så går fokus til overskriften, og Esc sender fokus tilbake til «Vis spørsmålet» (Beslutning 7)

Gitt kjerneflytene opplasting, repetisjon, quiz og kildevisning
Når brukeren tester dem med NVDA (Windows) og VoiceOver (iPhone) og med bare tastatur etter sjekklisten i 5.6
Så virker fokusrekkefølgen, kunngjøringene og etikettene slik Accessibility Floor beskriver, og hvert funn er rettet eller ført inn som kjent begrensning (UX-DR19, Beslutning 3)
```

</frozen-after-approval>

## 5. Teknisk utforming

**5.1 Kontrast (Beslutning 1).**
- En ny klasse i `app/globals.css`, for eksempel `.muted-surface`, som bare i lyst tema setter `--muted-foreground: 0 0% 40%` for elementet og det som ligger i det (#666666: 5,26:1 på #f5f5f5, 5,74:1 på hvitt). I mørkt tema (`.dark .muted-surface`) beholdes 63,9 %.
- Klassen settes på de to beholderne: Q&A-boblen (`qa-session.tsx:172`) og tilbakemeldingskortet (`quiz-session.tsx:909`). Delte komponenter inni dem (for eksempel kilde-teksten) arver verdien uten å endres.
- `components/ui/sonner.tsx`: `cancelButton` får `group-[.toast]:text-foreground` i stedet for `group-[.toast]:text-muted-foreground` (U1).
- Ingen endring i `--muted-foreground` på `:root` eller `.dark`.

**5.2 Innlogging og registrering (Beslutning 5).**
- `app/auth/login/page.tsx` og `app/auth/sign-up/page.tsx`: den ytre `<div>` blir `<main>`.
- `components/login-form.tsx` og `components/sign-up-form.tsx`: `CardTitle` byttes ut med en `<h1>` med samme klasser (`text-2xl font-semibold leading-none tracking-tight`). `components/ui/card.tsx` endres ikke, siden `CardTitle` ikke brukes andre steder.

**5.3 Fokusring på lenker (Beslutning 6).**
- En regel i `@layer base` i `app/globals.css` for `a:focus-visible`: samme 1 px-ring som knappene (`outline-none`, `ring-1 ring-ring`, med `rounded-sm` så ringen følger lenken). Knapper og felt endres ikke (U2).
- Regelen ligger i base-laget, så lenker som rendres som `Button asChild` beholder knappenes egne klasser.

**5.4 Panelet for svake punkter (Beslutning 7).**
- `features/weak-points/components/weak-point-detail-sheet.tsx`: `onOpenAutoFocus` forhindrer standarden og fokuserer `SheetTitle` (ref og `tabIndex={-1}`, med en fokusring som overskriftene ellers) i stedet for `closeRef`.
- jsdom-testen «V8» i `tests/unit/weak-points-list.test.tsx` (fokus til «Lukk») oppdateres til overskriften.
- `onCloseAutoFocus` er uendret: fokus går fortsatt tilbake til riktig «Vis spørsmålet».

**5.5 Den permanente axe-testen (Beslutning 4, 5).**
- **Avhengighet:** `@axe-core/playwright` som devDependency med fast versjon `4.10.2`. Det er versjonen som ble brukt i kartleggingen; 4.14.1 er under to uker gammel.
- **Fil:** `tests/e2e/a11y.spec.ts`. Den kjører bare i Chromium: legges til i `CHROMIUM_ONLY` i `playwright.config.ts`, og `tests/security/mobile-e2e-structure.test.ts` (som i dag sjekker at bare `core-loop.spec.ts` er der) oppdateres.
- **Seed:** `seedMobileUser` / `deleteMobileUser`, samme mønster som `mobile-layout.spec.ts` og `qa.spec.ts`. Ingen registrering gjennom UI, og Claude erstattes av den falske serveren.
- **Sider:** de 3 offentlige rutene utlogget og de 13 app-rutene innlogget (samme liste som `mobile-layout.spec.ts`, med de ekstra tilstandene der), pluss `not-found` (en ukjent kurs-id). Lyst og mørkt tema ved 1280 px (`page.emulateMedia({ colorScheme })`; `ThemeProvider` følger systemet), og lyst tema ved 360 px.
- **Åpne tilstander** (lyst og mørkt ved 1280, lyst ved 360):
  - dialogene slett konto (e-posten lastet), slett kurs, endre navn på kurs, slett dokument og rediger element;
  - panelet for svake punkter;
  - kildevisningen (delt visning ved 1280 px og `Sheet` ved 360 px, tekstlaget lastet);
  - baksiden av et repetisjonskort;
  - Q&A med et svar;
  - quiz-tilbakemelding.
- **Før hver skanning** venter testen på `networkidle` og på at endelige animasjoner er ferdige (samme `waitForAnimations` som `mobile-layout.spec.ts`), så overlegg og innanimasjoner ikke gjør kontrastsjekken usikker.
- **Feiler på:** `violations` med de fire WCAG-taggene. Feilmeldingen lister regel, alvor, side, tilstand og elementets `target`.
- **Rapporteres, men feiler ikke:** `incomplete` for `color-contrast`, som en Playwright-annotasjon.
- **Dekning:** en strukturtest (i `mobile-e2e-structure.test.ts` eller en ny `tests/security/a11y-structure.test.ts`) sjekker at axe-testens ruteliste har én oppføring per `app/**/page.tsx`, som for mobile-layout.
- `tests/security/weak-points-structure.test.ts`: listen over spec-filer får `tests/e2e/a11y.spec.ts`.

**5.6 Sjekkliste for skjermleser og tastatur (Beslutning 3; kjøres av brukeren med NVDA på Windows og VoiceOver på iPhone).**

Hvert punkt får: OK, rettet (med commit) eller kjent begrensning.

*Generelt (begge skjermleserne):*
- G1. Sidetittelen leses ved hver navigering, og `<h1>` finnes på hver side (overskriftsnavigering: H i NVDA, rotoren i VoiceOver).
- G2. Landemerkene `banner` (header) og `main` finnes. Innlogging og registrering har nå også `main`.
- G3. Knappene i headeren («Velg fargetema», «Slett kontoen», «Logg ut») har forståelige navn.

*Opplasting* (`/courses/[id]/upload`):
- O1. Med bare tastatur: «Tilbake til kurset», «Velg filer», «Om databehandling». «Velg filer» åpner filvelgeren.
- O2. En fil med feil type eller størrelse: feilen leses opp automatisk (én polite region), og feltet viser til den.
- O3. Etter opplasting: dokumentet vises i listen, og overgangen til dokumentsiden er forståelig.
- O4. Dokumentsiden under generering: stegene leses opp når de blir ferdige («<Steg> er ferdig.»), og til slutt «Studiemateriellet er klart.», én gang per steg og aldri per element.

*Repetisjon* (`/documents/[id]/repetisjon` og kursvarianten):
- R1. Et nytt kort: fokus på kortets overskrift, og forsiden leses.
- R2. «Vis baksiden» (Enter eller mellomrom): «Baksiden vises.» kunngjøres (live-regionen), fokus står på baksiden («Bakside»), og teksten kan leses. Noter om noe leses to ganger.
- R3. «Kunne den» / «Kunne den ikke»: neste kort får fokus på overskriften, og fremdriften kunngjøres én gang.
- R4. Kilde-knappen leses som «s. N, åpne side N».

*Quiz* (dokumentquiz og quiz med svake punkter):
- Q1. Fokus på «Spørsmål N av M» ved hvert nytt spørsmål.
- Q2. Svaralternativene er én radiogruppe med spørsmålet som navn. Piltastene og tastene 1–4 (bare inne i gruppen) velger.
- Q3. «Svar»: fokus til dommen («Riktig» eller «Feil»), som leses **én gang**, uten dobbel opplesning fra en live-region.
- Q4. Tilbakemeldingen: «Riktig svar» og «Ditt svar» er merket med tekst, ikke bare farge. Forklaringen og en eventuell grunn til at det ikke er verifisert leses.
- Q5. Kortsvar: feltet har etikett, Ctrl+Enter sender, og «Sjekker …» leses mens vurderingen pågår.
- Q6. Resultatsiden: poengsummen leses.

*Kildevisning* (fra en kilde-knapp i materiell, quiz eller Q&A):
- K1. Åpning: fokus på «Side N av M» (desktop: delt visning uten fokusfelle; iPhone: fullskjerms `Sheet`).
- K2. «Forrige side» / «Neste side» og ←/→ i headeren bytter side, og den nye overskriften leses.
- K3. PDF-siden: tekstlaget leses (lerretet er skjult). «Vis som tekst» gir hele teksten som vanlig tekst.
- K4. «Lukk» og Esc: fokus tilbake til kilde-knappen.

*Svake punkter og slett konto (kontroll av rettelsene i denne storyen):*
- S1. Panelet for svake punkter: fokus på overskriften ved åpning (Beslutning 7), og Esc sender fokus tilbake til «Vis spørsmålet».
- S2. Slett konto: «Henter e-postadressen …» leses, fokus går til feltet når e-posten er klar, og etiketten leses med e-posten.

## 6. Oppgaver

1. **Kontrast** (5.1), med en strukturtest eller DOM-test som viser at begge beholderne har klassen. axe-testen i oppgave 5 er selve beviset.
2. **Innlogging og registrering** (5.2), med DOM-tester: én `<h1>` med teksten, og innholdet i `<main>`.
3. **Fokusring på lenker** (5.3). En kildetest sjekker at base-regelen finnes; en Playwright-sjekk i axe-testen sjekker at en lenke med fokus har `box-shadow` og ikke bare `outline: auto`.
4. **Panelet for svake punkter** (5.4), med oppdatert jsdom-test.
5. **axe-testen** (5.5): avhengighet, spec-fil, `CHROMIUM_ONLY`, strukturtestene.
6. **Full verifisering:** tsc, lint, `npm test`, E2E i alle tre motorer (axe-testen bare i Chromium), en nettlesersjekk mot dev, og 0 testbrukere igjen.
7. **Tre-reviewer-runde, patch-runde, secrets-scan og commit.** Ingen prod-migrasjon.
8. **Etter merge:** brukeren kjører sjekklisten i 5.6 (NVDA og VoiceOver). Funn rettes (egen liten patch) eller føres i `deferred-work.md`. Resultatet føres i Verifisering.

## 7. Standardvalg

- **Ingen nye tekster for brukeren.**
- **Kontrastverdien:** `0 0% 40%` (#666666) i lyst tema for `.muted-surface`; mørkt tema uendret.
- **axe-taggene:** `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`. Ingen `best-practice`, ingen `wcag22*`.
- **Viewport:** 1280×900 og 360×740.

## 8. Grenser og kjente begrensninger

- axe finner bare en del av mulige feil. Manuell testing (5.6) dekker resten for kjerneflytene.
- axe-testen kjører bare i Chromium (Beslutning 4). Firefox og WebKit dekkes av de eksisterende E2E-testene for oppførsel, ikke for axe.
- `app/courses/error.tsx` skannes ikke av axe, fordi den ikke kan fremkalles stabilt i E2E. Toastene skannes heller ikke: de forsvinner etter noen sekunder, og innholdet er vanlig tekst på `bg-background` (U4, godtatt).
- Opplastingsfeltet før databehandlingsvarselet er bekreftet (`opacity-50`) regnes som en inaktiv komponent, som er unntatt fra 1.4.3. Det skannes ikke i en egen tilstand.
- PDF-er uten tekstlag eller tagger kan leses dårlig av skjermlesere. «Vis som tekst» er veien rundt (EXPERIENCE.md); det endres ikke her.

## 9. Spec Change Log

- 2026-12-02: v1-utkast skrevet av orkestratoren etter kartleggingen og beslutningene Q1–Q4 og to direkte avgjørelser. Selvgjennomgangen fant U1–U4, som legges fram før frys.
- 2026-12-02: U1–U4 avklart og innarbeidet (U1 (b), U2 (a), U3 til orientering, U4 godtatt). v1 godkjent og frosset (menneskelig godkjenning). Del 1–4 ligger i `<frozen-after-approval>`-blokken; `status: frozen`, `baseline_commit: '9593bc5'`. Sjekksum for blokken (ankret `awk` fra linjen som starter med `<frozen-after-approval` til linjen som starter med `</frozen-after-approval>`, `tr -d '\r' | sha256sum`): `3ebe21d5c3fdd5f42347ef98ca0321dc55266e0a8239b8b76c1e6e0ba6e45c9b`.
- 2026-12-02: Beslutning 8 etter frys (H1, besluttet av brukeren): de røde fargene er rettet i hele appen (`--destructive` i lyst tema, ny `--destructive-text`). Den frosne blokken er ikke endret. Se Review Triage Log.
- 2026-12-03: Story 7.2 lukket. Merget til `main` i `ae6f58d`, og Vercel-utrullingen var grønn. Studenten verifiserte i prod: det visuelle, VoiceOver på iPhone og NVDA på Windows (se Verifisering). Tre flyter ble ikke testet med skjermleser i denne runden og er notert som ikke dekket. `status: done`, og sjekksummen er uendret.

## Implementasjonsnotater

### Avklaringer før frys (U1–U4, 2026-12-02)

Menneskelige avklaringer: **U1** alternativ (b), **U2** alternativ (a), **U3** til orientering (jsdom-testen V8 oppdateres), **U4** godtatt som foreslått. Innarbeidet i Beslutning 1 og 6, del 3, 4, 5.1, 5.3 og 8. Den opprinnelige teksten står under.

- **U1 (faktarettelse; toast-stilen).** Kartleggingsrapporten sa at toast-beskrivelsen har samme kontrastproblem. Det stemmer ikke: i `components/ui/sonner.tsx` står beskrivelsen (`description`) som `text-muted-foreground` på toastens `bg-background` (hvitt, 4,74:1) og består. Bare `cancelButton` er dempet tekst på `bg-muted` (4,34:1), og appen bruker aldri en avbryt-knapp i toastene. Alternativer:
  - (a) la `sonner.tsx` være (ingen synlig effekt i dag);
  - (b) gi `cancelButton` `text-foreground` så den består hvis den tas i bruk senere.
  Anbefaling: (b), én linje og ingen risiko.
- **U2 (faktarettelse; tykkelsen på fokusringen).** Kartleggingsrapporten sa at knapper og felt har en «2 px ring». Det stemmer ikke: «2px solid» var Tailwinds gjennomsiktige `outline-none`. Den synlige ringen er `ring-1`, altså 1 px. Beslutning 6 sier både «2px» og «samme som knappene», og det går ikke sammen. Alternativer:
  - (a) lenker får samme ring som knappene, `ring-1` (1 px). Konsistent, og rører bare lenker.
  - (b) både lenker og knapper og felt får `ring-2` (2 px). Tydeligere, men endrer alle knapper og felt i appen (`button.tsx`, `input.tsx`, `textarea.tsx` og andre ui-komponenter).
  Anbefaling: (a). WCAG 2.1 (2.4.7) krever bare synlig fokus, og 1 px i `--ring` (#0a0a0a i lyst, #d4d4d4 i mørkt tema) er synlig.
- **U3 (Beslutning 7 endrer et valg fra Story 3.4).** Fokus på «Lukk» var ikke en frossen beslutning i spec 3.4, men ble gjort eksplisitt i patch-runden der (V8, `onOpenAutoFocus`). Endringen krever at jsdom-testen V8 oppdateres. Ingen ny produktbeslutning, bare til orientering.
- **U4 (omfanget av «every screen»).** Forslaget skanner de 16 rutene, `not-found` og de åpne tilstandene, men ikke `app/courses/error.tsx` (kan ikke fremkalles stabilt) og ikke toastene (forsvinner etter noen sekunder, og innholdet er vanlig tekst på `bg-background`). Er det godt nok, eller skal en toast skannes (for eksempel etter at et kurs er opprettet)?

### Implementasjon (2026-12-02, oppgave 1–6)

**Filer:**
- **Kontrast (oppgave 1):** `app/globals.css` har fått `.muted-surface` i `@layer components` (lyst tema 40 %, `.dark .muted-surface` 63,9 %). Klassen er satt på Q&A-boblen (`features/qa/components/qa-session.tsx`) og tilbakemeldingskortet (`features/quiz/quiz-session.tsx`). I `components/ui/sonner.tsx` har `cancelButton` fått `text-foreground` (U1).
- **Innlogging og registrering (oppgave 2):** den ytre `<div>` er `<main>` i `app/auth/login/page.tsx` og `app/auth/sign-up/page.tsx`. `CardTitle` er byttet ut med `<h1>` (samme klasser) i `components/login-form.tsx` og `components/sign-up-form.tsx`, og den ubrukte `CardTitle`-importen er fjernet.
- **Fokusring på lenker (oppgave 3):** `a:focus-visible { @apply rounded-sm outline-none ring-1 ring-ring; }` i `@layer base` (etter review B1 = E1: `:where(a):focus-visible`, se Review Triage Log).
- **Panelet for svake punkter (oppgave 4):** `weak-point-detail-sheet.tsx` fokuserer `SheetTitle` (ref, `tabIndex={-1}`, `focus:outline-none`, som overskriften i kildevisningen). `closeRef` er fjernet.
- **axe-testen (oppgave 5):**
  - `@axe-core/playwright` 4.10.2 som devDependency med fast versjon (`package.json`, `package-lock.json`).
  - Ny `tests/e2e/a11y.spec.ts`. I `playwright.config.ts` står `A11Y_CHROMIUM_ONLY`, og `CHROMIUM_ONLY` er utvidet.
  - Ny `tests/security/a11y-structure.test.ts`: rutedekning, regler, varianter, motor, versjon, kontrast-tokens og fokusregelen. Den har også en vakt mot `bg-muted` sammen med `text-muted-foreground` på samme element.
  - `tests/security/mobile-e2e-structure.test.ts` er oppdatert for den nye `CHROMIUM_ONLY`, og `weak-points-structure.test.ts` har fått spec-filen i listen.
  - Ny `tests/unit/auth-pages.test.tsx`, og jsdom-testen V8 i `tests/unit/weak-points-list.test.tsx` er oppdatert (fokus på overskriften, Esc tilbake til «Vis spørsmålet»).

**Faktarettelse til del 1 (frossen, ikke endret):** kartleggingen kjørte `@axe-core/playwright` 4.10.2, og den bruker sin egen `axe-core` 4.10.3. Det står «axe-core 4.14» i del 1; 4.14.0 er en annen kopi i `node_modules` som ikke ble brukt. Funnene er de samme. Den permanente testen bruker den samme 4.10.2 / 4.10.3.

**Kontroll av at testen faktisk fanger feilen:** med `muted-surface` fjernet midlertidig fra Q&A-boblen feilet axe-testen (1280, lyst tema) med `Q&A with an answer (1280 light) — color-contrast [serious] … .text-xs.text-muted-foreground`. Med fiksen på plass igjen består den.

**Kontrastsjekker axe ikke kunne avgjøre** (annotasjoner, ikke feil), etter at testen venter på animasjoner: 12 skjermer, alle med årsaken «partially overlaps» eller «overlapped by another element»:
- dialogene (tittel og beskrivelse);
- panelet for svake punkter;
- kildevisningen, der pdf.js-tekstlaget er gjennomsiktige `span`-er over lerretet, som de skal være.

Teksten er `text-foreground` eller `text-muted-foreground` på hvit eller mørk kortbakgrunn (4,74:1 eller bedre). Ingen tiltak.

**Verifisering etter oppgave 1–6:**
- `tsc` og lint er rene.
- `npm test`: 112 filer og 2093 tester er grønne.
- E2E (chromium, firefox og webkit): 25 grønne og 2 hoppet over med vilje. axe-testen er 11 av 11 grønne i chromium.
- 0 testbrukere igjen på dev.
- Sjekksummen er uendret (`3ebe21d5…`).

## Review Triage Log

### Pass 1 (2026-12-02): tre reviewere på `story72-review.diff`

Reviewerne var Blind Hunter (B#), Edge Case Hunter (E#) og Verification Gap (V#). Risikoene var A (kontrasten), B (lenkeringen), C (axe-testen dekker det den sier) og D (fokus i panelet).

| Risiko | Blind Hunter | Verification Gap | Edge Case Hunter |
|---|---|---|---|
| A | holder | holder | holder lokalt; app-bred feil funnet (E2) |
| B | delvis brutt (B1) | delvis | delvis brutt (E1) |
| C | delvis brutt (B4) | holder | delvis brutt (E3) |
| D | holder | holder | holder |

| Funn | Hva | Rute | Utfall |
|---|---|---|---|
| B1 = E1 | `a:focus-visible` (0,1,1) slo en lenkes egne utilities: en `Button asChild`-lenke fikk `rounded-sm` i stedet for `rounded-md` ved tastaturfokus | teknisk | **Rettet:** `:where(a):focus-visible` (0,1,0). Ny E2E-sjekk: «Last opp»-lenken beholder 6px radius under `:focus-visible`. Mutasjonssjekk: med den gamle selektoren feiler den (4px). Strukturtesten forbyr den nakne selektoren. |
| B4 = V3 = E3 | Ingenting sjekket at mørkt tema faktisk var aktivt før skanningen, så en «1280 dark» kunne skanne lyst tema | teknisk | **Rettet:** `scan()` sjekker først `dark`/`light`-klassen på `<html>`. Strukturtesten krever sjekken. |
| V4 | Kildevisningen ble skannet uten å vite om den var åpen som dialog (360) eller i panel (1280) | teknisk | **Rettet:** sjekk av dialog synlig under 1024 px og 0 dialoger ellers. |
| E9 | `test.setTimeout(240_000)` var unødvendig etter at ventingen ble strammet inn | teknisk | **Rettet:** fjernet; testene holder seg innenfor standardtiden. |
| B2, E4 | Kommentarer som beskrev gammel oppførsel (networkidle, fokusregelen) | teknisk | **Rettet** (kommentarene). |
| B8 | Overskriften i spec-filen og i testene stemte ikke med beslutningsnummereringen | teknisk | **Rettet.** |
| V1 | Strukturtesten leste rutelisten med kommentarene, så en utkommentert rute telte som dekket | teknisk | **Rettet:** `withoutComments()`, og løkkene må gå gjennom hele listene (ingen `slice`/`filter`). |
| V2 | Ingenting sikret at alle åpne tilstander ble skannet og at hver test endte i `expectNoViolations` | teknisk | **Rettet:** strukturtesten krever settet av tilstander og nøyaktig fire `expectNoViolations(found);`. Brudd filtreres ikke. |
| B5 | Testen for lenkeringen sammenlignet hele `box-shadow` | teknisk | **Rettet:** bare ringsegmentet `0px 0px 0px 1px` sammenlignes, og `outline` må være gjennomsiktig. |
| B3 = E5 = V6 | Vakten mot `bg-muted` sammen med `text-muted-foreground` ble beskrevet som sterkere enn den er | teknisk | **Rettet:** nytt navn og en kommentar om grensene; axe-skanningen er den egentlige vakten. |
| V10 | Spec-en manglet et sted for resultatene fra sjekklisten i 5.6 | teknisk | **Rettet:** plassholder under Verifisering nedenfor. |
| **E2** | `text-destructive` er 3,76:1 på lys og 1,98:1 på mørk bakgrunn, og `destructive-foreground` på `destructive` er 3,61:1 i lyst tema. Dette er reelle brudd på WCAG 1.4.3 i rundt 23 filer, utenfor det skannede settet (feilmeldinger og destruktive knapper vises ikke i noen skannet tilstand). | **menneskelig beslutning (H1)** | **Rettet** etter Beslutning 8 (se nedenfor). |
| B6 | Testene i `a11y.spec.ts` kjører serielt per variant | utsatt | Fungerer; parallellisering kan gjøres senere. Se deferred-work.md. |
| B7 | Den mørke verdien 63,9 % står to steder (token og `.dark .muted-surface`) | utsatt | Strukturtesten låser begge. Se deferred-work.md. |
| V5 / E6 | Bare én variant av tilbakemeldingen i quizen skannes (riktig/feil, ikke alle typer) | utsatt | Se deferred-work.md. |
| V7 | Lenkeringen er E2E-testet på én lenke (logoen) og én `Button`-lenke | utsatt | Regelen er global; se deferred-work.md. |
| V8 | Det er ikke bevist at best-practice-funnet `region` er borte, fordi testen bare kjører WCAG-tagger (Beslutning 5) | utsatt | Se deferred-work.md. |
| V9 | Bare «incomplete» for `color-contrast` annoteres; andre uavgjorte regler vises ikke | utsatt | Se deferred-work.md. |
| E8 | En lenke som brytes over flere linjer får ringen per linjeboks | utsatt | Kosmetisk; se deferred-work.md. |
| E7 | Shift+Tab fra den fokuserte overskriften i panelet går ikke ut av panelet | avvist | Tilsiktet: fokusfellen i dialogen, samme som i kildevisningen (Beslutning 7). |

### Pass 2 (2026-12-02): egen konsistenssjekk etter patchene

- Sjekksummen for den frosne blokken er uendret (`3ebe21d5…`).
- Strukturtesten (14 tester) og `tsc` er grønne. axe-testen i chromium er 11 av 11 grønne etter patchene.
- Mutasjonssjekkene:
  - Med `muted-surface` fjernet fra Q&A-boblen feiler axe-testen (fra implementasjonen).
  - Med `a:focus-visible` i stedet for `:where(a):focus-visible` feiler radius-sjekken (forventet «6px», fikk «4px»). Begge filene er satt tilbake.
- Ingen nye funn. Ingen endring i Beslutning 1–7. E2 venter på menneskelig beslutning.

### H1 → Beslutning 8 (besluttet av bruker 2026-12-02: fiks nå)

Beslutningen er tatt etter frys, av samme type som U1–U4, og endrer ikke den frosne blokken. Den utvider kontrastfiksen fra Beslutning 1 til de røde fargene i hele appen.

- **Lyst tema:** `--destructive` går fra `0 84.2% 60.2%` til `0 84.2% 46%`. Én verdi løser begge bruksområdene: rød tekst på hvitt får 5,22:1 (var 3,76), og hvit tekst på knappen får 5,00:1 (var 3,61). `--destructive-foreground` er uendret.
- **Mørkt tema:** `--destructive` (`0 62.8% 30.6%`) og `--destructive-foreground` (`0 0% 98%`) er uendret, siden knappen allerede har 9,60:1.
- **Ny token for tekst:** `--destructive-text` er `0 62.8% 60%` i mørkt tema (5,21:1 mot bakgrunnen, var 1,98:1) og lik `--destructive` i lyst tema. Den er tilgjengelig som Tailwind-fargen `destructive-text`.
- **Hvorfor mørkt tema trenger to tokens:** knappen trenger en mørk rød under lys tekst, mens rød tekst på mørk bakgrunn trenger en lys rød. Ingen enkelt lyshet gir minst 4,5:1 for begge (bekreftet av brukeren ved uttømmende skanning).
- **Klassebytte:** alle 22 forekomster av `text-destructive` som ren tekstfarge (21 filer: feilmeldinger med `role="alert"`, feillisten i opplastingen og `app/courses/error.tsx`) er byttet til `text-destructive-text`.
  - Teknisk sjekk før byttet: ingen av dem stod på samme element som `bg-destructive`. Knappen og badgen bruker `bg-destructive text-destructive-foreground` og er ikke endret.
  - Ordgrensen er kontrollert: `text-destructive-foreground` er urørt.

### Pass 3 (2026-12-02): Beslutning 8 verifisert

- **Kontrast etterregnet** med et node-skript (HSL → RGB → relativ luminans, som i kartleggingen):

  | Kombinasjon | Lyst tema | Mørkt tema |
  |---|---|---|
  | Tekst mot bakgrunn | 5,22:1 | 5,21:1 |
  | Knapp | 5,00:1 | 9,60:1 |

  Alle fire er ≥ 4,5:1.
- **Merknader fra etterregningen, ikke rettet:**
  - Mørk `--destructive-text` på en `bg-muted`-flate (14,9 %) gir 3,98:1. Ingen av de 22 forekomstene står på en muted-flate: feilmeldingene i opplastingen, Q&A og quizen er søsken av muted-elementene, ikke barn av dem.
  - Hover på knappen (`bg-destructive/90`) er 4,55:1 i lyst tema.
  - Hover på badgen (`/80`) er 4,00:1 i lyst tema. Badgene «Noe gikk galt» og «Kan ikke leses» er statusetiketter uten interaksjon; hover er en kortvarig tilstand.
- **Strukturtesten** (`tests/security/a11y-structure.test.ts`, nå 16 tester) låser de eksakte HSL-verdiene for `--destructive`, `--destructive-foreground` og `--destructive-text` i begge temaer, Tailwind-fargen, og at ingen fil bruker `text-destructive` som tekstfarge. axe kan ikke stoles på her, fordi kontrastregelen havner i «incomplete» i dialogene.
- **Mutasjonssjekker:** hver av disse ble fanget av strukturtesten, og filene ble satt tilbake byte-for-byte:
  - lyst `--destructive` tilbake til 60,2 %;
  - mørk `--destructive-text` satt til 30,6 %;
  - én `text-destructive` tilbake i `qa-session.tsx`.
- **Full verifisering:**
  - `tsc` og lint er rene.
  - `npm test`: 2098 av 2099 grønne i den samlede kjøringen. Den ene feilen var `tests/isolation/quiz-history.test.ts`, der `getPreviousWeakPointCount` traff sin abort-timeout på 3000 ms under parallell last mot dev; testen brukte 3911 ms. Filen er grønn alene (9 av 9). Ingen av filene er endret i denne storyen.
  - E2E (chromium, firefox og webkit): 25 grønne og 2 hoppet over med vilje. axe-testen er 11 av 11 grønne, bare i chromium.
  - 0 testbrukere igjen på dev.
  - Sjekksummen er uendret (`3ebe21d5…`).

## Verifisering

### Automatiske tester og utrulling

- Resultatene etter patch-runden og Beslutning 8 står i Pass 3 i Review Triage Log:
  - `tsc` og lint er rene;
  - `npm test` 2098 av 2099 i den samlede kjøringen; den ene var et timeout-flak, og filen er grønn alene;
  - E2E 25 grønne og 2 hoppet over med vilje;
  - axe 11 av 11 grønne i chromium;
  - 0 testbrukere igjen på dev.
- Secrets-scan før commit `dab1b4f` var ren.
- Utrulling:
  - ingen migrasjon;
  - merge `ae6f58d` til `main`, Vercel success 2026-12-02.

### Prod, visuelt (2026-12-03, bekreftet av studenten på aistudybuddy-plum.vercel.app)

- **Rød feiltekst:** tydelig og lesbar (testet på feilen i «Spør dokumentet»). OK.
- **Rød knapp:** mørkere rød med lesbar hvit tekst i slettedialogen for et element i studiematerialet. OK.
  - Bekreftelsesknappene i slettedialogene for kurs, dokument og konto er nøytrale (`bg-primary`). Det er de bevisst og har alltid vært, etter Story 7.1 H4; Story 7.2 har ikke endret dem.
- **Grå flater i lyst tema** (Q&A-boblen, tilbakemeldingen i quizen): en anelse mørkere grå. OK.
- **Fokusring på lenker:** synlig på lenken i headeren. OK.
- **Panelet for svake punkter:** Esc sender fokus tilbake til «Vis spørsmålet». OK.
- **Innlogging og registrering:** begge sidene har `<main>` og én ekte `<h1>` (sjekket i DevTools). OK.

### Skjermleser: VoiceOver (iPhone), kjørt av studenten

- **Kildehenvisningen på et spørsmål:** meningsfull og lest riktig. OK.
- **Kursoversikten** (forsiden med alle kurs): OK.

### Skjermleser: NVDA (Windows), kjørt av studenten

- **Overskrifter på flere sider:** ga mening og ble lest riktig. OK.
- **Tab gjennom en opplastingsside:** OK.
- **Tilbakemeldingen i quizen:** NVDA leser «Riktig» eller «Feil» når svaret kommer, uten at brukeren må lete etter det. Det bekrefter at fokus flyttes til tilbakemeldingen. OK.
- **Panelet for svake punkter:** OK.

### Ikke dekket i denne verifiseringsrunden

Disse ble ikke eksplisitt testet med skjermleser, og regnes ikke som bestått:
- repetisjonskortet (Tier 1);
- flyten for å slette kontoen;
- en faktisk utløst opplastingsfeil (på opplastingssiden ble bare Tab-navigering sjekket).

### Resultat

Ingen avvik observert i prod. Kjente, godtatte begrensninger og utsatte punkter står i `deferred-work.md` og i Review Triage Log (B6, B7, V5/E6, V7–V9, E8, rød tekst på muted-flater og hover på badgen).
