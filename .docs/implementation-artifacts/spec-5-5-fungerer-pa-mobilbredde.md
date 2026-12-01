---
spec: spec-5-5-fungerer-pa-mobilbredde
stories: ["5.5 Fungerer på mobilbredde"]
epic: 5
status: done
baseline_commit: 'f81aaa1'
version: v2
frs: [NFR5]
ads: [AD-5]
ux: [UX-DR5, UX-DR6, UX-DR7]
---

# Story 5.5 — Fungerer på mobilbredde

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## 1. Formål og omfang

Som student vil jeg at hele appen skal fungere på telefonen min, slik at jeg kan øve hvor jeg enn er.

**Omfang (AC-grunnlaget fra epics.md, ordrett):**
- **360 px:** på en skjerm med telefonbredde skal kurs, opplasting, genereringsfremdrift, materiallister, repetisjon, quiz og svake punkter være brukbare, uten horisontal scrolling og uten at zoom er deaktivert (NFR5).
- **Kildevisningen:** den skal åpne som en fullskjerms `Sheet` med det festede elementet, slik Story 2.6 allerede spesifiserte (UX-DR6). Den er bygget og testet, og røres ikke med mindre noe konkret er galt.
- **Nettlesere:** appen skal fungere i gjeldende Chrome, Edge, Firefox og Safari på desktop, og i Safari på iOS og Chrome på Android. Det gjelder også react-pdf-gjengivelsen, som PRD-en selv markerer som en antakelse å verifisere (NFR5, `[ASSUMPTION]`).
- **Playwright:** Playwright-suiten skal også dekke kjerneløypen i en mobil viewport. Se Beslutning 4 for hvordan, og avvik A1 for hvor det avviker fra AC-ens ordlyd.

**Utvidet omfang (besluttet av orkestratoren, se Beslutning 1–2):** forsiden (`/`), auth-sidene (`/auth/login`, `/auth/sign-up`) og den kjente, utsatte overflyt-saken i kildechippen fra Story 5.2 (H5).

**Overflaten:** 15 ruter (`app/**/page.tsx`): 12 i appen pluss `/`, `/auth/login` og `/auth/sign-up`.

**Ingen ny migrasjon, ingen ny RPC.** Faktainnhentingen fant ingenting som tilsier det. Storyen handler bare om layout, CSS, viewport og nettleserstøtte. Ingen datamodell, tilgangsregel eller RPC berøres.

## 2. Beslutninger

**Beslutning 1 (besluttet direkte; ikke en reell produktavveining):** auth-sidene og forsiden tas med i omfanget selv om AC-en i epics.md ikke nevner dem. Historien heter «hele appen fungerer på mobil», og kostnaden er lav: auth-sidene arver allerede `md:p-10` fra starteren, og forsiden har allerede `sm:`-klasser.

**Beslutning 2 (besluttet direkte):** den utsatte saken fra Story 5.2 (H5: lange dokumentnavn kan flyte over kildechippen på mobil, `features/material/components/source-chip.tsx:42, 86`) rettes i denne storyen med `break-words`/`min-w-0` på elementet med navnet. Det er nettopp det kravet om «ingen horisontal scrolling» gjelder. Det ville vært selvmotsigende å erklære 5.5 ferdig med en kjent overflyt-sak stående åpen. Oppføringen i `deferred-work.md` merkes som løst når fiksen er inne.

**Beslutning 3 (besluttet direkte; teknisk konvensjon):** resten av appen bruker Tailwinds standard-breakpoints, mobil først. Uten prefiks gjelder 360 px-grunnlinjen, og `sm:` slår inn fra 640 px osv.
- Kildevisningen har sin egen `matchMedia`-baserte `lg`-grense (1024 px, `DESKTOP_QUERY` i `features/material/components/source-view.tsx`), og den røres ikke. Den virker og er testdekket. Blokken «source view, mobile (< lg)» i `tests/unit/source-view.test.tsx` har 4 tester, og desktopblokken flere.
- Ingen ny, konkurrerende breakpoint-definisjon innføres.

**Beslutning 4 (brukerens eksplisitte valg, med P1):** AC-ens «the Playwright suite also runs the core flow in a mobile viewport» dekkes av en egen Playwright-test for mobillayout, `tests/e2e/mobile-layout.spec.ts`.
- **Testbruker:** testen oppretter sin egen bruker med `auth.admin.createUser` og `email_confirm: true`, og logger inn med passord i nettleseren, samme mønster som smoke-testene. Det er ingen registrering via UI, så registreringsgrensen i Supabase Auth belastes ikke. Det gjøres ingen Claude-kall.
  - En lagret `storageState` fra `tests/e2e/core-loop.spec.ts` kan ikke gjenbrukes, fordi den testen sletter brukeren sin i `afterAll`.
- **Testdata:** testen legger inn data med admin-klienten, slik smoke-testene gjør i dag, så alle ruter med id-er viser innhold og ikke tomtilstander:
  - et kurs med to dokumenter;
  - for hvert dokument: sammendragspunkter, nøkkelbegreper, flashcards og spørsmål (flervalg og kortsvar), med fullført jobb og `ready`-status;
  - et tredje dokument med en jobb som pågår (`running`, noen steg i `steps_done`), så genereringsfremdriften på `/documents/[id]` vises;
  - minst ett besvart spørsmål (som gir svake punkter);
  - ett uferdig dokumentquiz-forsøk (spørsmålsvisning);
  - ett fullført forsøk (poengskjerm og «Tidligere quizer»);
  - ett svake-punkter-forsøk via `start_weak_points_quiz` med brukerens sesjon.
- **Opprydding:** `afterAll` sletter brukeren, og kaskaden fjerner alle data.
- **Hva testen sjekker:**
  - Viewport 360×740. Den besøker alle 15 rutene: de tre offentlige (`/`, `/auth/login`, `/auth/sign-up`) i en utlogget kontekst, og de 12 i appen innlogget.
  - På hver rute: `document.documentElement.scrollWidth <= window.innerWidth`, og at viewport-meta ikke inneholder `maximum-scale` eller `user-scalable=no`.
  - På minst én materialside åpnes kildevisningen, og det sjekkes at den er en fullskjerms `Sheet` uten horisontal overflyt.
- **Kjøring:** testen ligger i `tests/e2e/` med navnemønsteret `*.spec.ts`, så den kjører som del av `npm run test:e2e` (Beslutning 7).

**Beslutning 5 (besluttet direkte):** verifisering på ekte enheter (iOS Safari og Android Chrome) gjør brukeren selv manuelt mot prod, samme mønster som all annen prod-verifisering i prosjektet. Brukeren har bekreftet tilgang til både en iPhone og en Android-telefon, så begge dekkes i Verifisering. Dette automatiseres ikke; i dette miljøet finnes bare Edge/Chromium, Firefox og WebKit via Playwright (Beslutning 7), ikke ekte mobilnettlesere.

**Beslutning 6 (besluttet direkte):** `app/layout.tsx` eksporterer ingen `viewport` i dag, og Next.js-standarden antas å ikke sette `maximum-scale` eller `user-scalable=no`.
- Antakelsen verifiseres eksplisitt i oppgave 1 mot den rendrede `<meta name="viewport">` i et prod-bygg.
- Holder den, låses oppførselen med to tester:
  - en kildeskanning som feiler hvis `maximum-scale`, `maximumScale`, `user-scalable` eller `userScalable` legges til i `app/`, `components/`, `features/` eller `lib/`;
  - sjekken av den rendrede meta-taggen i mobillayout-testen (Beslutning 4).
- Det legges ikke til en unødvendig eksplisitt `viewport`-eksport.

**Beslutning 7 (brukerens valg av alternativ A for P3):** Firefox og WebKit legges til som egne Playwright-prosjekter i `playwright.config.ts`, ved siden av dagens Chromium-prosjekt (`channel: "msedge"`).
- **Nettlesere:** de installeres med `npx playwright install firefox webkit`. Nettverkstilgangen til nedlastingen sjekkes først (oppgave 2).
- **Hva som kjører hvor:**
  - Mobillayout-testen kjører mot alle tre motorene ved 360×740.
  - `core-loop.spec.ts` kjører bare i Chromium-prosjektet (avgrenset med `testIgnore` per prosjekt).
  - En eksplisitt miljøvariabel, `E2E_CORE_ALL_ENGINES=1`, opphever begrensningen for én kjøring. Den brukes i oppgave 8 og settes aldri som standard.
- **Begrunnelse for å holde kjerneløypen i Chromium:**
  - `core-loop.spec.ts` registrerer en ny bruker via UI per kjøring. Det bruker Anthropic-API-et, men mot den falske serveren (`tests/e2e/fake-anthropic-server.mjs`), ikke ekte Claude.
  - Å kjøre den i tre motorer ville gitt tre registreringer per `npm run test:e2e`. Det ville ofte tippet over registreringsgrensen (omtrent 30 per 5 min per IP) når E2E kjøres rett etter testsuiten, som allerede bruker rundt 24. Kjøretiden ville også omtrent tredoblet seg.
  - Kjerneløypen i Firefox og Safari på desktop sjekkes i stedet manuelt eller skriptet én gang i verifiseringen av denne storyen (oppgave 8).
- **WebKit er Safaris renderingsmotor, ikke Safari selv.** Playwrights WebKit-bygg på Windows avviker fra Safari på macOS og iOS, blant annet i PDF- og canvas-håndtering, mediespilling og enkelte nettleser-API-er. En grønn WebKit-kjøring erstatter derfor ikke verifisering i ekte Safari. Reell Safari-oppførsel, særlig react-pdf, bekreftes manuelt av brukeren på iPhone (Beslutning 5), og på desktop-Safari hvis brukeren har tilgang til en Mac.

## 3. Avvik fra AC-ens ordlyd

**A1 — Mobilviewport: layoutsjekk på forhåndsdata, ikke hele kjerneløypen** (bevisst avvik, samme disiplin som tidligere avvik i Story 5.1 og 5.2).
- **AC-en:** «the Playwright suite also runs the core flow in a mobile viewport».
- **Det som bygges:** mobillayout-testen (Beslutning 4) besøker alle 15 rutene med forhåndslagt innhold og sjekker overflyt, viewport-meta og kildevisningens `Sheet`. Den kjører ikke den UI-drevne løypen (registrering → opplasting → generering → quiz).
- **Begrunnelse:** den fulle løypen i enda en viewport ville doblet både kjøretiden og belastningen på registreringsgrensen per E2E-kjøring. En sjekk av layout, overflyt og zoom på forhåndslagt innhold dekker det AC-en faktisk er ute etter: at appen er brukbar på mobilbredde. Kjerneløypens funksjon er allerede dekket av `core-loop.spec.ts` på desktop, og av brukerens manuelle prod-verifisering på ekte telefoner.

## 4. Akseptansekriterier (Gherkin)

```gherkin
Gitt en skjerm på 360 px bredde
Når studenten bruker kurs, opplasting, genereringsfremdrift, materiallister, repetisjon, quiz og svake punkter
Så er hver skjerm brukbar, uten horisontal scrolling og uten at zoom er deaktivert (NFR5)
Og kildevisningen åpner som en fullskjerms Sheet med det festede elementet, slik Story 2.6 spesifiserte (UX-DR6)

Gitt gjeldende Chrome, Edge, Firefox og Safari på desktop, og Safari på iOS og Chrome på Android
Når Tier 1-løypen og kildevisningen prøves
Så fungerer de, inkludert react-pdf-sidegjengivelse på iOS Safari og Android Chrome, som UX-spec-en markerer som en antakelse å verifisere (NFR5)
Og Playwright-suiten dekker også mobil viewport med mobillayout-testen (Beslutning 4, avvik A1), i Chromium, Firefox og WebKit (Beslutning 7)
```

</frozen-after-approval>

## 5. Teknisk utforming

**5.1 Delt layout.** `components/app-header.tsx` og sideomslagene som bruker `mx-auto max-w-5xl px-4` eller `max-w-3xl` uten breakpoints, sjekkes for faktisk overflyt ved 360 px: lange kurs- og dokumentnavn og knapperader. Der det trengs, brukes `flex-wrap`, `break-words`/`min-w-0` eller `flex-col sm:flex-row`, samme mønster som i `course-list.tsx` og `create-course-form.tsx`.

**5.2 Overflyt i kildechippen (Beslutning 2).** I `features/material/components/source-chip.tsx` legges `min-w-0 break-words` på elementet som bærer dokumentnavnet, både i knappevarianten (`:42`) og i ren tekst-varianten (`:86`). Det omsluttende flex-elementet må også ha `min-w-0`, ellers virker ikke `break-words` i en flex-rad. jsdom kan ikke måle layout, så regresjonstesten for et langt, ubrutt filnavn er:
- en enhetstest av klassene;
- overflyt-sjekken i mobillayout-testen, med et bevisst langt, ubrutt filnavn i testdataene.

**5.3 Gjennomgang rute for rute (alle 15 ruter).** Hver rute lastes i en ekte nettleser ved 360 px og sjekkes for:
- horisontal scrolling;
- tekst som overlapper eller kuttes;
- knapper og kontroller som blir for smale eller utilgjengelige;
- at eksisterende `Sheet`, `Dialog` og `AlertDialog` oppfører seg riktig. De har shadcn sin standard mobilresponsivitet, men det bekreftes per rute.

Genereringsfremdriftsvisningen (`/documents/[documentId]`) og quiz- og repetisjonssidene har tettpakket tekst og tastaturhint, og trenger sannsynligvis mest justering. Materiallistene og svake punkter er enklere, siden de allerede er bygget rundt kortlister.

**5.4 Zoom og viewport (Beslutning 6).** Bekreft i det rendrede prod-bygget at `<meta name="viewport">` ikke inneholder `maximum-scale` eller `user-scalable=no`, og at ingen fil setter dem. Legg til kildeskanningen, slik at UX-DR7s «zoom is never disabled» håndheves fremover, ikke bare er sant i dag.

**5.5 Mobillayout-testen (Beslutning 4, 7).** `tests/e2e/mobile-layout.spec.ts`, kjørt i prosjektene `chromium` (msedge), `firefox` og `webkit` ved 360×740.
- **Data:** egen admin-opprettet bruker og innhold som i Beslutning 4.
- **Sjekker:** overflyt og viewport-meta på alle 15 ruter, og kildevisningens `Sheet`.
- **Opprydding:** i `afterAll`.
- **Konfigurasjon:** `playwright.config.ts` får tre prosjekter. Dagens felles `use.channel: "msedge"` flyttes inn i Chromium-prosjektet, og `core-loop.spec.ts` begrenses til Chromium.

## 6. Oppgaver

1. Verifiser viewport-antakelsen (Beslutning 6) mot den rendrede meta-taggen i et prod-bygg, og legg til kildeskanningen.
2. Sjekk nettverkstilgang og installer Playwrights Firefox og WebKit (`npx playwright install firefox webkit`). Legg inn de tre prosjektene i `playwright.config.ts`, med `core-loop.spec.ts` bare i Chromium (Beslutning 7).
3. Rett overflyten i kildechippen (Beslutning 2), med regresjonstest, og merk saken i `deferred-work.md` som løst.
4. Gå gjennom og rett delt layout: AppHeader og sideomslag (5.1).
5. Gå gjennom og rett hver av de 15 rutene ved 360 px (5.3), gruppert logisk i arbeidet:
   - forside og auth;
   - kurs og opplasting;
   - dokumentside og genereringsfremdrift;
   - materiallister;
   - quiz;
   - repetisjon;
   - svake punkter og historikk.

   Alt commites samlet på story-branchen etter review, som i tidligere stories.
6. Bygg mobillayout-testen (5.5). Verifiser først hvordan dokumentsiden håndterer en lagt-inn jobb som pågår. Prøver klienten å drive jobben videre (runner eller omforsøk), velges en jobbtilstand som viser fremdriften uten å starte generering, slik at testen er deterministisk og ikke gjør modellkall.
7. Kjør hele testsuiten, lint, tsc og build, `npm run test:e2e` (core-loop i Chromium, mobillayout i alle tre motorene), og en nettlesersjekk ved 360 px over alle rutene før reviewer-runden.
8. Kjør kjerneløypen i Firefox og WebKit på desktop én gang som del av verifiseringen. Bruk den eksisterende `core-loop.spec.ts`, kjørt med `E2E_CORE_ALL_ENGINES=1 npx playwright test core-loop --project firefox --project webkit` etter en pause for registreringsgrensen (to registreringer). Resultatet føres i Verifisering (Beslutning 7).
9. Tre-reviewer-runde (Blind Hunter, Edge Case Hunter og Verification Gap) med minst disse navngitte risikoene:
   - **(A)** At ingen av endringene i 5.1–5.3 gir regresjon i desktoplayouten (≥ lg). Sjekkes med hele testsuiten og en skriptet nettlesersjekk på 1400 px etter endringene.
   - **(B)** At kildeskanningen og sjekken av viewport-meta faktisk fanger en `maximum-scale=1` som legges inn igjen. Bevises ved å legge den inn midlertidig og se testene feile.
10. Patch-runde.
11. Secrets-scan før commit.
12. Lukking. Verifisering fylles med:
    - de automatiserte resultatene, også Firefox- og WebKit-kjøringene;
    - brukerens egen manuelle prod-verifisering på ekte iPhone (Safari) og ekte Android (Chrome). Minst: kildevisningens PDF-gjengivelse, kjerneløypen (opplasting → generering → quiz/repetisjon) og at zoom virker (pinch-to-zoom ikke blokkert).

## 7. Standardvalg

- 360 px er referansebredden for «telefonbredde» (AC-ens egen verdi). Viewporten i testene er 360×740.
- Ingen native app og ingen egen mobil-URL eller subdomene: samme app, responsiv.
- Eksisterende mobilmønstre for `Sheet` og `Dialog` fra shadcn og fra kildevisningen (Story 2.6) gjenbrukes der de allerede dekker behovet. Ingen nye UI-komponenter innføres.

## 8. Grenser og kjente begrensninger

- Ingen endring i datamodell, RLS, grants eller RPC-er.
- Ingen endring i kildevisningens `DESKTOP_QUERY`/1024 px-grense eller i testdekningen av den.
- Ingen ny, konkurrerende breakpoint-konvensjon (Beslutning 3).
- `core-loop.spec.ts` kjører ikke automatisk i Firefox og WebKit (Beslutning 7); kjerneløypen i disse motorene sjekkes én gang i verifiseringen.
- WebKit i Playwright er ikke Safari (Beslutning 7). Safari-spesifikk oppførsel, særlig react-pdf, dekkes bare av brukerens manuelle verifisering.
- jsdom kan ikke måle layout. Overflyt verifiseres bare i ekte nettlesermotorer (mobillayout-testen og nettlesersjekker).

## 9. Spec Change Log

- 2026-11-30: v1 skrevet av orkestratoren etter faktainnhentingen.
- 2026-11-30: v1 → v2.
  - **Faktafeil rettet:**
    - Rutetallet er 15 totalt (12 i appen pluss `/`, `/auth/login`, `/auth/sign-up`).
    - 4 tester (ikke seks) i blokken «source view, mobile (< lg)».
    - `storageState` fra `core-loop.spec.ts` kan ikke gjenbrukes (brukeren slettes i `afterAll`), og er erstattet av en egen admin-opprettet bruker.
    - Risiko A sjekkes uten skjermbildetester, som ikke finnes.
    - Skrivefeilen «Génerérings-» er rettet.
    - Oppgave 1s henvisning er rettet.
    - Frontmatter har samme format som spec 5.1–5.4.
    - `core-loop.spec.ts` bruker den falske Anthropic-serveren, ikke ekte Claude-kall.
  - **Brukerens beslutninger innarbeidet:**
    - P1: testdata i mobillayout-testen (Beslutning 4).
    - P2: avvik A1 (del 3).
    - P3: alternativ A, med Firefox og WebKit som Playwright-prosjekter (Beslutning 7).
  - **Orkestratorens valg innenfor P3:** `core-loop.spec.ts` bare i Chromium, og kjerneløypen i Firefox og WebKit én gang i verifiseringen (oppgave 8), med begrunnelse i Beslutning 7.
  - **Testdataene utvidet**, så alle rutene viser innhold:
    - et tredje dokument med pågående jobb, for genereringsfremdriften;
    - sammendragspunkter, for `/sammendrag`;
    - et langt, ubrutt filnavn, for overflyten i kildechippen.
  - **Konsistenssjekk runde 2:**
    - Et kjønnet pronomen om brukeren er fjernet (Beslutning 5).
    - Oppgave 8 var selvmotsigende: med `core-loop.spec.ts` begrenset til Chromium gir `--project firefox` ingen kjøring. Bryteren `E2E_CORE_ALL_ENGINES=1` er lagt til (Beslutning 7).
    - Testdataene for genereringsfremdriften må ikke få klienten til å starte generering. Det verifiseres først (oppgave 6).
- 2026-11-30: v2 godkjent og frosset (menneskelig godkjenning). Del 1–4 (omfang, beslutninger, avvik og akseptansekriterier) ligger i `<frozen-after-approval>`-blokken; `status: frozen`, `baseline_commit: 'f81aaa1'`. Del 5–9 er arbeidsdeler.
- 2026-12-01: verifisert i prod (iPhone Safari, Android Chrome) og lukket, `status: done`. Android-funnet i kildevisningen ble rettet separat (`e5f8c5b`), se Verifisering.

## Implementasjonsnotater

- 2026-11-30, implementasjon (oppgave 1–7): bygget på branchen `story/5-5-fungerer-pa-mobilbredde` fra f81aaa1. Ingen migrasjon, ingen RPC, ingen endring i `DESKTOP_QUERY`.
  - **Oppgave 1 (viewport, beslutning 6):** antakelsen holder. Prod-bygget (`next build` + `next start`) rendrer `<meta name="viewport" content="width=device-width, initial-scale=1"/>` på `/`, `/auth/login` og `/auth/sign-up`; ingen `viewport`-eksport er lagt til.
    - Kildeskanning: `tests/security/viewport-zoom.test.ts` feiler på `maximum-scale`, `maximumScale`, `user-scalable` eller `userScalable` (uansett verdi, uavhengig av store/små bokstaver) i `app/`, `components/`, `features/`, `lib/` og i `proxy.ts`/`next.config.*`, og sjekker selv at mønsteret fanger hver form.
    - Ny fakta: Story 2.6 hadde allerede en smalere sjekk (`tests/unit/source-view-guards.test.ts`, «zoom is never disabled»: `app/layout.tsx` og `app`/`components`/`features`, ikke `lib`, og bare `userScalable: false`/`user-scalable=no`). Den er beholdt uendret; den nye skanningen er den strengere.
  - **Oppgave 2 (Firefox og WebKit, beslutning 7):** nettverkstilgang sjekket (Playwright-CDN svarer), `npx playwright install firefox webkit` installerte Firefox (firefox-1555) og WebKit 27.2 (webkit-2370).
    - `playwright.config.ts`: `channel: "msedge"` er flyttet fra felles `use` inn i prosjektet `chromium`; prosjektene `firefox` og `webkit` har `testIgnore: CHROMIUM_ONLY` (`["**/core-loop.spec.ts"]`, tom liste når `E2E_CORE_ALL_ENGINES=1`). webServer, den falske Anthropic-serveren og env-håndteringen er uendret.
    - Prosjektene bruker bare `browserName` (+ `channel`), ikke `devices[...]`-forhåndsinnstillinger, så Chromium-kjøringen av `core-loop.spec.ts` har samme viewport og user agent som før.
    - `npx playwright test --list`: core-loop bare i chromium; med `E2E_CORE_ALL_ENGINES=1` i alle tre.
    - Strukturtest: `tests/security/mobile-e2e-structure.test.ts` (tre prosjekter, `msedge` bare i chromium, bryteren, 360×740, egen admin-opprettet bruker, dev-vakt før klientene).
  - **Oppgave 3 (kildechippen, beslutning 2):** `features/material/components/source-chip.tsx`: `min-w-0 break-words` på `<span>` med «Kilde: <navn>,» i knappevarianten, `min-w-0` på chipens flex-rad, og `min-w-0 break-words` på `<p>` i ren tekst-varianten. `break-words` holdt (ingen `break-all`): flex-raden er `flex-wrap`, så etiketten får egen linje og brytes inne i det lange ordet. Enhetstest `tests/unit/source-chip-wrap.test.tsx` (klassene i begge former og at `className` fortsatt flettes inn). Oppføringen i `deferred-work.md` (Story 5.2 E7/H5) har fått en `resolution:`-linje.
  - **Oppgave 4–5 (delt layout og de 15 rutene ved 360 px):** gjennomgått i ekte nettleser (Edge, Firefox og WebKit, 360×740) mot prod-bygg pekt mot dev med en midlertidig admin-opprettet bruker og innholdet fra oppgave 6, med et bevisst langt, ubrutt kursnavn og dokumentnavn. Per rute: horisontal overflyt (alle elementer utenfor viewporten logget), skjermbilder vurdert manuelt, og i tillegg åpne tilstander: kildevisningens Sheet, svakt punkt-Sheet, rediger- og slettedialoger for materiell, kurs og dokument, «Om databehandling», «Vis baksiden» i begge repetisjonene og tilbakemeldingskortet i dokument- og svake punkter-quizen.
    - AppHeader og sideomslagene: ingen overflyt og ingen endring nødvendig (lenke + to kontroller får plass ved 360 px; omslagene har `px-4` og `w-full`).
    - Feil funnet og rettet (bare layoutklasser):
      - `/courses/[courseId]` (svake punkter-listen, og tilbakemeldingen i svake punkter-quizen): kildechippens lange navn ga 741 px sidebredde. Rettet i oppgave 3.
      - `/courses/[courseId]` «Slett» på et dokument: AlertDialog med langt dokumentnavn ble 1010 px bred. `features/documents/components/delete-document-dialog.tsx`: `min-w-0` på `AlertDialogHeader`, `break-words` på tittelen.
      - `/courses` «Slett» på et kurs: samme feil (757 px) i `features/courses/components/delete-course-dialog.tsx`, samme retting.
      - `/courses` «Endre navn»: dialogen ble 562 px bred av beskrivelsen med kursnavnet. `features/courses/components/rename-course-dialog.tsx`: `min-w-0` på skjemaet (grid-elementet), `break-words` på `DialogDescription`.
    - Uten funn (alle tre motorer): `/`, `/auth/login`, `/auth/sign-up`, `/courses`, `/courses/[courseId]/upload`, `/courses/[courseId]/repetisjon`, `/courses/[courseId]/quiz/[attemptId]`, `/documents/[documentId]` (ferdig jobb og genereringsfremdrift), `sammendrag`, `nokkelbegreper`, `flashcards`, `sporsmal`, `/documents/[documentId]/repetisjon` og `/documents/[documentId]/quiz/[attemptId]` (spørsmål, tilbakemelding og poengskjerm). Overskrifter og undertitler med navn hadde allerede `break-words`; flervalgsknapper, tastaturhint, fremdriftslisten og kortlistene bryter riktig.
    - Det eneste gjenværende «klippet» er kursnavnet inne i `<input>` i «Endre navn», som ruller internt slik et tekstfelt skal.
    - Desktop (risiko A, foreløpig): samme gjennomgang i Edge ved 1400 px etter rettingene ga ingen overflyt; dialogene ser ut som før for vanlige navn.
  - **Oppgave 6 (mobillayout-testen):** `tests/e2e/mobile-layout.spec.ts` med testdata og opprydding i `tests/e2e/mobile-seed.ts` (ikke `*.spec.ts`, så Playwright kjører den ikke alene).
    - **Jobbtilstand for fremdriften:** verifisert først. `/documents/[id]` rendrer `JobProgress`, som bare følger raden (Realtime-abonnement og én lesing av `generation_jobs`); runneren startes bare av `startGeneration`/`retryGeneration` (Server Actions), og «Prøv igjen» vises bare for en mislykket eller foreldet (heartbeat > 6 min) jobb. Valgt tilstand: `status: "running"`, `planned_steps` alle fire, `steps_done: ["summaries", "key_concepts"]`, `heartbeat_at` = nå (siden viser «Studiemateriellet lages nå.» og «Flashcards — pågår»). Ingen modellkall.
    - Data (beslutning 4): bruker fra `auth.admin.createUser` (`email_confirm: true`, prefiks `e2e-mobile-`), innlogging med passord i nettleseren; behandlingsvarselet kvittert; ett kurs med langt, ubrutt navn; dokument A (langt, ubrutt filnavn, ekte 3-siders PDF i Storage så kildevisningen kan vise siden) og B (`uke6-indekser.pdf`), hver med en fullført jobb som skrev sammendrag (2 seksjoner × 3 punkter), 4 nøkkelbegreper, 5 flashcards og 5 spørsmål (3 flervalg, 2 kortsvar) gjennom `replace_material`; dokument C med den pågående jobben; et fullført quizforsøk på A; et uferdig forsøk på A; et svake punkter-forsøk fra `start_weak_points_quiz` med brukerens sesjon.
    - Avvik i detalj: de svake punktene er to *flervalgsspørsmål* (begge kortsvarene lagret som `correct` med `submit_short_answer`, slik Server Actionen gjør etter Claude-kallet). Dermed kan svake punkter-forsøket besvares i nettleseren uten et tilbakemeldingskall; spec-en krever bare «minst ett besvart spørsmål».
    - Sjekker: alle 15 rutene (de tre offentlige utlogget, de 12 innlogget) pluss poengskjermen og fremdriftsvisningen; på hver: `scrollWidth <= innerWidth` (= 360) og viewport-meta med `width=device-width` og uten `maximum-scale`/`user-scalable=no`. På `/sammendrag` åpnes kildevisningen fra en chip: `dialog` på x = 0, bredde 360, full høyde, «Side 1 av 3», det festede punktet og «Lukk», uten horisontal overflyt; lukkes igjen.
    - Opprydding: `beforeAll` feier brukere med prefikset `e2e-mobile-` fra en avbrutt kjøring; `afterAll` sletter Storage-objektene og så brukeren, og sjekker at brukeren og radene i `courses`, `documents` og `quiz_attempts` er borte. En feil midt i seedingen sletter brukeren før den kastes videre. Etter alle kjøringene: 0 `e2e-mobile-`-brukere på dev.
    - Ny fakta (WebKit): innloggingsskjemaet er kontrollert, og verdier fylt inn før hydrering ble nullstilt i WebKit (e-postfeltet tomt, «Feil e-post eller passord.»). Testen venter på `networkidle` og fyller på nytt til begge verdiene står (`toPass`). Ikke endret i appen: det krever at noen skriver i feltet før siden er hydrert. Ikke observert i Edge eller Firefox.
  - **Strukturtest endret:** `tests/security/weak-points-structure.test.ts` (Story 3.4) krevde at `tests/e2e/core-loop.spec.ts` var den eneste `*.spec.ts`; den forventer nå også `tests/e2e/mobile-layout.spec.ts` (følger av beslutning 4).
  - **Oppgave 7 (kjøringer, 2026-11-30):** `npx tsc --noEmit` 0; `npm run lint` 0; `npx vitest run tests/unit tests/security` 80 filer / 1559 tester grønne; `npx next build` grønt; `npx playwright test mobile-layout` 6/6 (chromium/Edge 2/2, firefox 2/2, webkit 2/2, 1,7 min inkl. bygg). Nettlesersjekk ved 360 px over alle rutene i alle tre motorer: ingen overflyt etter rettingene. Ikke kjørt her (etter avtale, registreringsgrensen): full `npm test`, full `npm run test:e2e` og `core-loop.spec.ts`.
- 2026-11-30, koordinatorens verifisering etter oppgave 1–7: I første hele `npm run test:e2e` feilet mobillayout-testen i WebKit ved målingen av kildevisningens `Sheet`: `y` = 224 i stedet for ≤ 1. Skjermbildet viste Sheet-en midt i inn-animasjonen nedenfra; det var en timingfeil i testen, ikke i layouten. `tests/e2e/mobile-layout.spec.ts` venter nå på at Sheet-ens animasjoner er ferdige (`Promise.allSettled` over `getAnimations({ subtree: true })`, siden en avbrutt animasjon avviser `finished` med `AbortError`), og poller deretter posisjonen (`expect.poll` til `y` ≤ 1) før den måler. Etterpå var WebKit 5/5 grønn i egne kjøringer, og hele `npm run test:e2e` 7/7 (core-loop i Chromium, mobillayout 2/2 i hver av Chromium, Firefox og WebKit). Ingen testbrukere igjen på dev.
- 2026-11-30, patch-runde etter review pass 1: alle godkjente punkter i én runde. Del 1–4 og triage-tabellen er ikke endret.
  - **H1 (B2 = E2 = V5, verdier satt før hydrering i auth-skjemaene):** `components/login-form.tsx` og `components/sign-up-form.tsx` er nå *ukontrollerte* (ingen `value`/`onChange`/`useState` for feltene). Innsendingen leser verdiene fra skjemaet med `FormData` via ny hjelper `readAuthFields` i `components/auth-messages.ts`. Inputene har `name` (`email`, `password`, `repeatPassword`).
    - Valgt fordi det er den minste og sikreste endringen: React rører aldri feltverdien, verken ved hydrering eller etterpå, så både «feltet viser verdien, men state er tom» (review) og «React nullstiller feltet ved hydrering» (sett i WebKit i oppgave 6) er borte. Valideringen (`submitLogin`/`submitSignUp`), feiltekstene, `aria-*`, `autoComplete`, dobbeltinnsendingsvakten og videresendingen er uendret.
    - Ekstra, ikke bedt om: skjemaene har fått `method="post"`. Med `name` på feltene ville en innsending *før* hydrering ellers blitt en GET med passordet i URL-en. Sjekket mot prod-bygget: en rå POST til `/auth/login` og `/auth/sign-up` gir 200 med siden på nytt (dataene forkastes, ingenting i URL-en).
    - Tester: `tests/unit/auth-forms-prehydration.test.tsx` (7). Verdier settes med den native `value`-setteren uten input-hendelse, og innsendingen skal gi nøyaktig DOM-verdiene til `signInWithPassword`/`signUp` (mocket). Testene sjekker også `name` og `method="post"`, at valideringsmeldingene fortsatt vises, og at vanlig skriving virker.
    - `tests/e2e/mobile-layout.spec.ts`: løkken som fylte inn på nytt er fjernet. `logIn` fyller hvert felt én gang rett etter `commit` (altså gjerne før hydrering) og venter bare på `networkidle` før klikket. Strukturtesten krever nøyaktig to `.fill(` og ingen `toPass` i `logIn`.
  - **H2 (E1):** `min-w-0` på kurslenken i `features/courses/components/course-list.tsx`. Mobiltesten kjører alle rutene på nytt ved 768 px (`setViewportSize` i samme test, så ingen ekstra innlogging), med det lange, ubrutte kursnavnet.
  - **V1 = E7:** mobiltesten åpner «Slett» og «Endre navn på …» på `/courses` og «Slett <langt filnavn>» på kurssiden ved 360 px. Boksen til `alertdialog`/`dialog` må ligge innenfor 0–360, og dens `scrollWidth ≤ clientWidth`. Deretter «Avbryt». jsdom-klassetest: `tests/unit/long-name-wrap.test.tsx` (de tre dialogene: `min-w-0` på grid-elementet og `break-words` på teksten med navnet; kurslenken).
  - **V2:** egen `describe` bare for chromium ved 1400×900. Den kjører `checkRoute` på alle 15 rutene, sjekker at «Kilde: uke6-indekser.pdf,» og første «s. N» står på samme linje (midtpunktene innen 2 px, etiketten lavere enn to knappehøyder) og at slettedialogen for dokumentet er 512 ± 2 px bred.
    - For å få en chip med kort navn på kurssiden har seedingen fått et fullført forsøk også på dokument B, med ett feil flervalgssvar. Kurset har nå tre svake punkter, og svake punkter-forsøket har 3 spørsmål.
  - **E3 = V3 og B5:** `expectPageFits` leser alle `meta[name="viewport"]` og krever nøyaktig én. Ingen av dem kan inneholde `maximum-scale` eller `user-scalable` (uansett verdi, `/…/i`).
  - **B1 = E4 = V8:** `waitForAnimations` hopper over uendelige animasjoner (`getComputedTiming().iterations !== Infinity`) og kjører ventingen mot en timer på 5 s. Kildevisningen må i tillegg vise et `canvas` (siden er faktisk gjengitt).
  - **B4:** `Math.abs(y) ≤ 1` og `VIEWPORT.height − 1 ≤ høyde ≤ VIEWPORT.height + 1` (`expectFullScreenSheet`).
  - **V4:** i svake punkter-forsøket velges et feil flervalgssvar (ingen modellkall), og siden måles igjen med tilbakemeldingskortet og chippen. Med feil svar blir alle svake punkter stående, som desktop-testen trenger. «Vis baksiden» i dokumentrepetisjonen måles igjen. Et detaljark for svake punkter på kurssiden får samme fullskjermsjekk som kildevisningen.
  - **B6 = E5:** `sweepMobileUsers` (`tests/e2e/mobile-seed.ts`) sletter bare `e2e-mobile-`-brukere med `created_at` eldre enn 30 min.
  - **E6:** feiler oppryddingen i catch-blokken til `seedMobileUser`, svelges den feilen, og den *opprinnelige* feilen kastes. Det er gjort med `try { … } catch {}` og `throw error` etterpå, ikke med `try/finally`: `throw` i `finally` brytes av ESLints `no-unsafe-finally`. Effekten er den samme. En bruker som blir liggende, ryddes av en senere kjøring.
  - **V6:** `tests/security/mobile-e2e-structure.test.ts`:
    - utleder rutene fra `app/**/page.tsx` (15) og krever at hver har en `pattern: "…"`- eller `material("…")`-oppføring i `mobile-layout.spec.ts`, og omvendt;
    - krever sjekkene av overflyt og meta-tag (inkludert `querySelectorAll`, nøyaktig én tag og de to `/i`-mønstrene);
    - forbyr `Registrer deg` og `signUp` i spec-en, og godtar `/auth/sign-up` bare som rute (to forekomster).
    - Rutetabellen i spec-en (`PUBLIC_ROUTES`, `appRoutes`) har derfor én oppføring per `page.tsx`, med `pattern`.
  - **V7:** `afterAll` krever at `storage.from(BUCKET).list(userId)` er tom (`BUCKET` eksporteres fra `mobile-seed.ts`).
  - **E9:** `playwright.config.ts`: `CORE_ALL_ENGINES = /^(1|true)$/i.test(E2E_CORE_ALL_ENGINES?.trim() ?? "")`. Strukturtesten prøver mønsteret mot `1`, `true`, `TRUE` og `True` (på) og `""`, `0`, `false`, `yes`, `11` og `truex` (av). `--list` gir core-loop i alle tre for `1`, `true` og `TRUE`, og bare i chromium for `no`.
  - **E8 (bare notert):** fokus havnet én gang på `<body>` etter lukking i WebKit (134/135). Dialogkoden er uendret i 5.5 (bare `min-w-0`/`break-words`), og det ser ut som tidsavhengig fokusretur i Radix. Ingen endring.
  - **Kjøringer:**
    - `npx tsc --noEmit` 0; `npm run lint` 0.
    - `npx vitest run tests/unit tests/security`: 82 filer / 1574 tester grønne.
    - `npx next build` grønt, via Playwrights webServer.
    - `npx playwright test mobile-layout`: 7 bestått og 2 hoppet over etter design (desktop-testen i firefox og webkit). Det gir chromium 3/3, firefox 2/2 og webkit 2/2. Første kjøring feilet bare i desktop-testen, fordi svake punkter-forsøket var besvart riktig og gruppen med kort navn forsvant; testen velger nå et bestemt feil svar.
    - WebKit for seg med `--repeat-each 3`: 6/6 bestått (3 × 2; desktop-testen hoppet over 3 ganger etter design).
    - Etter kjøringene er det 0 `e2e-mobile-`-brukere på dev.
    - Ikke kjørt (etter avtale): full `npm test`, full `test:e2e` og core-loop.

## Review Triage Log

Pass 1 (2026-11-30). B = blind hunter, E = edge-case hunter, V = verification gap. Ingen høy-alvorlige funn. Ett eksisterende appfeil ble bekreftet i ekte WebKit: autoutfylling før hydrering i auth-skjemaene (B2 = E2 = V5). Én eksisterende overflyt ved mellombredder: kurslisten ved 640/768 px (E1).

Verdikter på de navngitte risikoene:

- **A (ingen regresjon på desktop, ≥ lg):** alle tre trygge.
  - **Kodelesing (B):**
    - Diffen legger ikke til noen `sm:`/`md:`/`lg:`-klasser, bare `min-w-0`/`break-words` i fire komponenter.
    - `break-words` (`overflow-wrap: break-word`) bryter bare ord som ikke får plass på en linje. `min-w-0` endrer ikke min-content eller bryting for vanlig tekst.
    - Chippens foreldre er alle `flex-col`. Dialogenes `grid` beholder `sm:max-w-lg`.
  - **Ekte nettleser (E):** Edge, Firefox og WebKit ved 1400, 1024, 768, 640 og 360 px.
    - Chippen ble målt i materiallister, kursrepetisjonen, tilbakemeldingskortene i begge quizene, svake-punkter-listen og detaljarket. Den har ingen overflyt, og etiketten står på én linje ved ≥ 1024 px.
    - Dialogene: 3 dialoger × 9 navnevarianter × 5 bredder. De er 512 px ved ≥ 640 px, med knappene i rad, og stablet under 640 px.
    - De 14 appvisningene ved 1400 px hadde ingen overflyt, og skjermbildene ser normale ut.
  - **Testdekning (V):** ingen automatisk sjekk på desktopbredde (V2), og E2E åpner ikke dialogene (V1 = E7).
- **B (zoom-skanningen fanger zoom-sperre som legges inn igjen):** bevist av alle tre med midlertidige endringer som er fjernet igjen.
  - `export const viewport = { maximumScale: 1, userScalable: false }` og en rå `<meta … maximum-scale=1, user-scalable=no>` i `app/layout.tsx` (også med blandet store/små bokstaver og mellomrom) fikk begge `viewport-zoom.test.ts` til å feile med `app/layout.tsx` som funn. Etter tilbakestilling: 3/3 grønne.
  - Koordinatoren bekreftet til slutt at `git diff -- app/` er tom.
  - E2E-sjekken av meta-taggen fanger `viewport`-eksporten, men ikke en ekstra rå meta-tag etter Next sin standard, fordi `querySelector` bare leser den første (E3 = V3). Kildeskanningen fanger begge.
  - Dette fanges ikke: zoom-sperre via CSS/JS (`touch-action: none`, `gesturestart`). Det er utenfor beslutning 6; i dag finnes bare `touch-none` på rullefeltet i scroll-area, som er ufarlig.
- **WebKit-timingrettelsen:** alle tre: den skjuler ikke en ekte layoutfeil.
  - `expect.poll` er avgrenset av `expect.timeout` (30 s), og en `boundingBox` som er null gir NaN og feiler.
  - x, bredde, høyde og indre overflyt sjekkes etterpå på selve `role=dialog`.
  - Svakhet (B1 = E4 = V8): ventingen tar med uendelige animasjoner (`animate-pulse` i `PageSkeleton`, med `subtree: true`). Den kan da henge til testens tidsavbrudd på 300 s i stedet for å feile tydelig.
- **De tre dialogene i andre bruksmønstre:** B og E trygge.
  - Ventetilstand (`aria-busy`, Esc sperret), feilmelding (konstant tekst uten navn), knapperad og fokusretur er uendret.
  - E målte 134/135 fokusretur til utløseren. Én gang i WebKit havnet fokus på `<body>` (E8). Det ser ut som timing i Radix, og koden er uendret.
- **Ingen stille regresjon på større skjermer (15 ruter):** trygt.
  - Diffen endrer ingen sideomslag og legger ikke til noen `flex-col sm:flex-row`.
  - Ved 1400 px hadde ingen av de 14 visningene overflyt.
  - Én eksisterende overflyt ved mellombredder fra `main` (E1).

| # | Funn | Dom | Bevis | Rute |
|---|------|-----|-------|------|
| B2 = E2 = V5 | **Auth-skjemaene mister verdier satt før hydrering.** `sign-up-form.tsx` og `login-form.tsx` er kontrollerte med `useState("")`. En verdi satt i én enkelt input-hendelse før hydrering, slik iOS/Safari AutoFill, passordhåndterere eller Playwrights `fill()` gjør, blir stående synlig i feltet mens state er `""`. Innsending gir da «Skriv inn en gyldig e-postadresse.» eller feil passord. Inputene mangler også `name`, så en innsending før hydrering blir en vanlig GET som mister data. Feilen fantes fra starteren, så den er ikke en regresjon i 5.5. | middels (reell appfeil, ikke en testeffekt) | E reproduserte i WebKit på `/auth/sign-up`: feltet viser `student@eksempel.no` etter hydrering, innsendingen avvises, og Edge/Firefox er upåvirket. Oppgave 8: `core-loop` feilet i WebKit ved registreringen av samme grunn. Mobiltesten omgår det på innlogging med en løkke som fyller inn på nytt. | **menneske (H1)**: rette nå i 5.5 (les verdiene med `FormData` ved innsending, `name` på inputene, fjern omgåelsen i testen, kjør oppgave 8 i WebKit på nytt), eller utsette til `deferred-work.md` og dekke det i den manuelle iPhone-verifiseringen |
| E1 | Kurslisten flyter over ved 640 og 768 px. Fra `sm:` blir raden `flex-row`, og lenken med kursnavnet har `min-width: auto`, så et langt, ubrutt navn skyver knappene ut av skjermen. Målt til 953 px bred i alle tre motorene. Fantes på `main`; ikke regresjon. | middels (utenfor 360 px-kravet, men samme klasse feil) | `features/courses/components/course-list.tsx:21, 25`; E i ekte nettleser | **menneske (H2)**: rette nå (`min-w-0` på lenken, og et pass ved 768 px i mobillayout-testen), eller utsette |
| V1 = E7 | De tre dialogrettingene har ingen regresjonstest. E2E åpner ingen dialoger, og `documentElement.scrollWidth` ser ikke fast posisjonerte dialoger. | middels (test) | `delete-document-dialog.tsx:68-69`, `delete-course-dialog.tsx:61-62`, `rename-course-dialog.tsx:70, 73` | forslag: rettes nå. Åpne «Slett»/«Endre navn» på `/courses` og «Slett» på et dokument ved 360 px, og sjekk at dialogens boks er innenfor 0–360 og at dens `scrollWidth ≤ clientWidth`. Legg til en jsdom-test av klassene. |
| V2 | Risiko A hviler bare på en manuell sjekk; ingen automatisk sjekk på desktopbredde | middels (test/prosess) | oppgave 9(A) | forslag: rettes nå. Ny `describe` bare for Chromium ved 1400×900 som kjører `checkRoute` på de 15 rutene, sjekker at «Kilde:» og første «s. N» står på samme linje for et kort navn, og at dialogbredden er ≈ 512 px. |
| E3 = V3 | E2E-sjekken av meta-taggen leser bare den første viewport-meta-taggen | lav | `mobile-layout.spec.ts:59` | forslag: rettes nå. Bruk `querySelectorAll`, krev nøyaktig én tag, og sjekk at ingen inneholder tokenene. |
| B5 | Sjekken under kjøring godtar `user-scalable=false`/`0.0` | nit | `mobile-layout.spec.ts`, `checkRoute` | forslag: rettes nå (`not.toMatch(/user-scalable/i)`, som i kildeskanningen) |
| B1 = E4 = V8 | Ventingen på animasjoner kan henge på uendelige animasjoner (skjelettet) til tidsavbruddet på 300 s | lav | `mobile-layout.spec.ts:182` | forslag: rettes nå. Hopp over uendelige animasjoner (`getComputedTiming().iterations !== Infinity`), og kjør ventingen mot en timer på ≈ 5 s. |
| B4 | Boksen til Sheet-en har ingen nedre grense på y og ingen øvre grense på høyde | nit | `mobile-layout.spec.ts` | forslag: rettes nå (`Math.abs(y) ≤ 1`, høyde ≤ viewport + 1) |
| V4 | Deler av AC 1 er bare dekket manuelt: tilbakemeldingskortet (der chippen målte 741 px), baksiden av kortet, detaljarket for svake punkter, opplasting med valgt fil | lav | `mobile-layout.spec.ts` | forslag: rettes nå. Svar på et flervalgsspørsmål i svake-punkter-forsøket (uten modellkall) og mål igjen. Snu et kort og mål igjen. Åpne ett detaljark og sjekk boksen. |
| B6 = E5 | Opprydningen sletter alle `e2e-mobile-`-brukere, også en annen samtidig kjørings levende bruker (en annen utvikler eller agent mot samme dev, eller hvis `workers` økes) | lav | `mobile-seed.ts:358-372` | forslag: rettes nå. Rydd bare brukere eldre enn ≈ 30 min (`created_at`). |
| E6 | Hvis `deleteMobileUser` kaster i catch-blokken, skjules den opprinnelige feilen fra testdataene | nit | `mobile-seed.ts:248` | forslag: rettes nå (`try/finally`, kast den opprinnelige feilen videre) |
| V6 | Strukturlåsene er bare tekst og delvise | lav | `mobile-e2e-structure.test.ts` | forslag: rettes nå. Krev meta- og overflyt-sjekkene i spec-en, utled rutelisten fra `app/**/page.tsx` (15) og krev hvert mønster, og forby `/auth/sign-up` utenfor den utloggede testen. |
| V7 | Opprydningen sjekker ikke Storage | nit | `mobile-layout.spec.ts:40-52` | forslag: rettes nå (`storage.list(userId)` er tom) |
| E9 | `E2E_CORE_ALL_ENGINES` godtar bare `"1"`; prosjektene kjører ikke `isMobile`/`hasTouch` | nit | `playwright.config.ts` | forslag: godta `1|true`. `isMobile` er utenfor omfanget; dekkes av den manuelle verifiseringen på ekte telefoner. |
| E8 | Fokus havnet én gang på `<body>` etter lukking i WebKit (134/135 riktige) | nit | Radix, uendret kode | bare notert |
| B3 | Flere reviewere testet midlertidige endringer i `app/layout.tsx` samtidig | nit (prosess) | — | dekket: koordinatoren bekreftet til slutt at `git diff -- app/` er tom |
| V9 | `scrollWidth` ser ikke innhold som klippes i `overflow-hidden` eller i portaler | nit | — | dekkes av boksmålingen fra V1/V4 |

Pass 2 (2026-11-30, patchrunde), status per rad:

- **B2 = E2 = V5 (H1)** — rettet (menneskelig beslutning 2026-11-30: rettes i 5.5).
  - `components/login-form.tsx` og `components/sign-up-form.tsx` er nå ukontrollerte: ingen `useState`/`value`/`onChange` på e-post og passord. Innsendingen leser verdiene fra skjemaet med `FormData` via `readAuthFields` (`components/auth-messages.ts`), og feltene har `name`.
  - Validering, feiltekster, `aria-*`, `autoComplete`, vernet mot dobbel innsending og videresendingen er uendret.
  - **Tillegg utover bestillingen:** `method="post"` på begge skjemaene, så en innsending før hydrering aldri blir en GET med passordet i URL-en. En rå POST til `/auth/login` og `/auth/sign-up` gir 200 og bare tegner siden på nytt.
  - **Tester:** `tests/unit/auth-forms-prehydration.test.tsx` (7): verdier satt med den native setteren uten input-hendelse sendes riktig; `name` og `method`; validering og vanlig tasting. Løkken som fylte inn på nytt i mobiltesten er fjernet, og strukturtesten krever nøyaktig to `.fill(` og ingen `toPass` i `logIn`.
- **E1 (H2)** — rettet (menneskelig beslutning 2026-11-30). `min-w-0` på kurslenken i `course-list.tsx`. Mobiltesten kjører alle rutene på nytt ved 768 px. jsdom-klassetest i `long-name-wrap.test.tsx`.
- **V1 = E7** — rettet. E2E ved 360 px åpner «Slett» og «Endre navn» på `/courses` og «Slett» på et dokument, sjekker at dialogens boks er innenfor 0–360 og at `scrollWidth ≤ clientWidth`, og avbryter. jsdom-klassetest for de tre dialogene.
- **V2** — rettet. En `describe` bare for Chromium ved 1400×900 sjekker:
  - overflyt på de 15 rutene;
  - at «Kilde:» og første «s. N» står på én linje for et kort navn;
  - at dialogen er 512 ± 2 px.

  Testdataene har fått et fullført forsøk med ett feil svar på dokument B, som gir et svakt punkt med kort navn.
- **E3 = V3, B5** — rettet. Alle `meta[name="viewport"]`-tagger leses; det skal være nøyaktig én, og ingen inneholder `maximum-scale` eller `user-scalable` (uansett verdi, uten skille mellom store og små bokstaver).
- **B1 = E4 = V8** — rettet. Uendelige animasjoner hoppes over, og ventingen kjøres mot en timer på 5 s. Kildevisningen må vise en tegnet `canvas`.
- **B4** — rettet: `|y| ≤ 1`, og høyden er innenfor ±1 px av viewporten.
- **V4** — rettet. Svar på et flervalgsspørsmål med et fast feil alternativ i svake-punkter-forsøket, uten modellkall, og mål tilbakemeldingskortet og chippen. Snu et repetisjonskort og mål. Detaljarket for svake punkter får samme fullskjerm-sjekk som kildevisningen.
- **B6 = E5** — rettet: opprydningen sletter bare `e2e-mobile-`-brukere eldre enn 30 min (`created_at`).
- **E6** — rettet: den opprinnelige feilen kastes alltid videre (try/catch rundt oppryddingen, ikke `finally`, på grunn av ESLint `no-unsafe-finally`).
- **V6** — rettet. Strukturtesten utleder de 15 rutene fra `app/**/page.tsx` og krever en tilsvarende rute i testen, og omvendt. Den krever overflyt- og meta-sjekkene, og forbyr `Registrer deg`/`signUp` i mobiltesten.
- **V7** — rettet: `afterAll` krever at `storage.from(BUCKET).list(userId)` er tom.
- **E9** — rettet: `E2E_CORE_ALL_ENGINES` godtar `1` og `true` (uten skille mellom store og små bokstaver). Testet i strukturtesten og med `--list`.
- **E8** — notert, ikke rettet. Dialogkoden er uendret, og det ser ut som timing i Radix (se Implementasjonsnotater).
- **B3** — dekket. **V9** — dekket av boksmålingene i V1/V4.
- **H3 (ny under verifiseringen etter patchrunden)**: rettet (menneskelig beslutning 2026-11-30, alternativ a).
  - **Funn:** hele `E2E_CORE_ALL_ENGINES=1 npm run test:e2e` viste samme feilklasse som H1 i «Nytt kurs». I WebKit ble `core-loop` stående på `/courses` med tomt felt og «Kursnavnet kan ikke være tomt.».
  - **Retting:** `features/courses/components/create-course-form.tsx` er ukontrollert og leser navnet med `FormData` ved innsending. Feltet tømmes med `form.reset()` etter opprettelse. `name="name"`, validering og feiltekster er uendret.
  - **Hvorfor bare dette skjemaet:** kartleggingen viste at `edit-item-dialog.tsx` og `rename-course-dialog.tsx` åpnes først etter et klikk, altså etter hydrering, og at `generation-form.tsx` bare har valg. Ingen av dem er utsatt på samme måte.
  - **Test:** `tests/unit/create-course-form-prehydration.test.tsx` (4). To av dem feiler uten rettingen.
- **Telleren i core-loop**: rettet. Telleren til den falske Anthropic-serveren deles av alle prosjektene i én Playwright-kjøring, så Firefox-kjøringen fikk 2 kall av hvert slag. `tests/e2e/core-loop.spec.ts` leser nå telleren før løypen og sjekker differansen.
- **Oppgave 8 (2026-11-30, etter H1 og H3)**: `E2E_CORE_ALL_ENGINES=1 npx playwright test core-loop --project firefox --project webkit` gir Firefox grønn (40 s) og WebKit grønn (32 s). Hele løypen går gjennom, fra registrering til svakt punkt borte, med nøyaktig 4 kall per kjøring.

## Verifisering

- **Automatiske tester og bygg (før commit `848a53d`, 2026-12-01):**
  - `npx tsc --noEmit` 0; `npm run lint` 0.
  - `npm test`: 99 filer / 1921 tester grønne. En tidligere kjøring hadde 12 filer med tidsavbrudd mot dev (forbigående); ny kjøring etter pause var grønn uten endringer.
  - E2E med `E2E_CORE_ALL_ENGINES=1` i chromium, firefox og webkit: 10 grønne, 2 hoppet over med vilje (desktop-passet i `mobile-layout` kjører bare i chromium). `core-loop` grønn i alle tre motorer, med riktig antall kall per kjøring på fake-serveren (delta, H3).
  - Sjekksummen for den frosne blokken uendret: `6fa22576abd0ee6e8e9df363a583f8b15e07b91f4c5dec7f1bddce71a18c44ad` (ankret `awk '/^<frozen-after-approval/…/^<\/frozen-after-approval>/'`, `tr -d '\r'`).
  - Secrets-scan av diffen mot `main` og nye filer (mønstre og de faktiske verdiene i `.env.local`/`.env.prod.local`, også utkommenterte linjer): ingen treff på ekte verdier; bare to falske testpassord i en enhetstest. 0 testbrukere igjen på dev.
- **Utrulling:** merge `2c886df` til `main` (ingen migrasjon), Vercel success 2026-12-01 12:50 UTC. Prod `/auth/login` svarte 200 med viewport-meta `width=device-width, initial-scale=1` (uten `maximum-scale`/`user-scalable`) og skjemaet med `method="post"` og `name="email"` (H1).
- **Prod, menneskelig verifisering (2026-12-01)** på ekte iPhone (Safari) og ekte Android (Samsung Galaxy A20e, Chrome 138.0.7204.179, Android 10), mot prod:
  - innlogging, også med AutoFill (H1), registrering og «Nytt kurs» (H3);
  - opplasting, generering, quiz og repetisjon (kjerneløypen);
  - pinch-to-zoom virker (beslutning om viewport);
  - lange kurs- og dokumentnavn bryter linjen uten sideveis scrolling; generell scrolling;
  - kildevisningen med PDF-siden som fullskjerms ark (react-pdf, NFR5).
- **Feil funnet på Android under verifiseringen, ikke en regresjon fra 5.5:**
  - **Symptom:** på Samsung-telefonen ga kildevisningen fra kurssiden «Noe gikk galt. Prøv igjen.» over hele siden (feilgrensen `app/courses/error.tsx`) i stedet for PDF-en. Alt annet i sjekklisten virket. (Første avlesning var i en innebygd nettleser; den avgjørende testen ble gjort i ekte Chrome.)
  - **Rotårsak:** pdfjs-dist 6.3.289 (Story 2.6, låst av react-pdf 11.0.0) bruker ferske TC39-API-er uten egen sjekk, som Chrome 138 mangler. Workeren kaller `Uint8Array.prototype.toHex` ved hver dokumentlasting, og `PDFPageProxy.render()` kaller `Map.prototype.getOrInsertComputed` synkront; react-pdf fanger ikke det synkrone unntaket. Bekreftet på telefonen med en midlertidig, frittstående render-test (branchen `debug/pdfjs-probe`, slettet).
  - **Fiks:** egen branch `fix/source-view-pdf-errors`, commit `85bc280`, merget som `e5f8c5b` (Vercel success 2026-12-01 15:16 UTC): beskyttede polyfyller på hovedtråden og i en egen worker-inngang (`features/material/pdfjs-polyfills.ts`, `pdf-worker.ts`), og `PdfErrorBoundary` slik at en feil i PDF-komponenten aldri tar ned siden. Dokumentert som tillegg til Beslutning 2 i spec 2.6 (Implementasjonsnotater).
  - **Bekreftet fikset** på samme telefon i prod: kildevisningen viser PDF-en både fra dokumentsiden og fra kurssiden (svake punkter).
