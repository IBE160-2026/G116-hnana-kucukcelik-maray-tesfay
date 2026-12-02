---
spec: spec-7-2-bedre-tilgjengelighet
stories: ["7.2 Bedre tilgjengelighet"]
epic: 7
status: frozen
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
