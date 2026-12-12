# Verifisering av funksjonskravene FR-1 til FR-32

**Dato:** 2026-12-10, oppdatert samme dag med en prod-sjekk av FR-2, FR-7, FR-8 og FR-15 (se «Prod-sjekk 2026-12-10» nederst)
**Utført av:** Claude Code (Claude Opus 5.5), etter oppdrag fra studenten. Ingen kode er endret.
**Kravkilde:** `.docs/planning-artifacts/prds/prd-ai-study-buddy-2026-10-16/prd.md`. Hvert krav er vurdert mot kravteksten og punktene under «Consequences (testable)».

## Metode

Hvert krav er sjekket mot tre kilder:

1. **Automatiserte tester.** Testnavnet er sitert som `fil:linje`. Filene ligger i `tests/` (unit, isolation, security, e2e).
   - Testene ble ikke kjørt på nytt for denne rapporten.
   - Siste fulle kjøring var 2026-12-09, på commit `aa9bcdf`: `npm test` ga 2173 av 2173 grønne i 115 filer.
   - Siste e2e-kjøring var 2026-12-07: 28 grønne og 2 hoppet over med vilje.
   - `tests/isolation/*` kjører mot dev-databasen med ekte brukere. `tests/e2e/*` kjører i nettleseren mot dev, med en falsk Anthropic-server.
2. **Dokumentert manuell prod-verifisering.** Dette er seksjonen Verifisering/Verification i spec-en.
3. **Kjente begrensninger** i `deferred-work.md`.

**Vurderingsregler:**
- **OPPNÅDD:** hvert testbart punkt har konkret evidens (en test eller en dokumentert prod-sjekk), og ingen kjent begrensning undergraver kravet.
- **DELVIS OPPNÅDD:** minst ett punkt mangler konkret evidens, eller kravet er bevisst eller kjent begrenset.
- **IKKE BEKREFTET:** ingen konkret evidens funnet.

**Viktig forbehold om evidensen:**
- Spec-ene for Epic 1, Story 2.1–2.6 og Story 3.1 har bare *planlagte* manuelle sjekker («Manual checks (if no CLI)» eller en tom sjekkliste). De har ingen registrert utførelse eller resultat.
- Fra Story 3.2 og utover er prod-verifiseringen dokumentert med dato og funn.
- For de tidlige kravene hviler derfor evidensen på de automatiserte testene, og på senere prod-sjekker som går gjennom de samme flytene. Eksempler er Story 5.5 (ekte iPhone og Android: innlogging, registrering, nytt kurs, opplasting, generering, quiz, repetisjon og kildevisning) og SM-2/SM-3-uttrekket fra prod 2026-12-07.

---

## Oversikt

| FR | Krav (kort) | Vurdering | Evidens / kilde |
|---|---|---|---|
| FR-1 | Registrering; e-post i bruk avvises; passord < 8 avvises; aldri klartekst | **DELVIS** | Testene `auth/auth-flows.test.ts:56` (e-post tatt) og `:46` (7 tegn → `weak_password`). Prod: registrering verifisert i 5.5. Klartekst-punktet har ingen egen test, se merknad. |
| FR-2 | Innlogging og utlogging; generisk feil; etter utlogging sendes beskyttede sider til login | **OPPNÅDD** | Testene `auth/auth-flows.test.ts:69` (feil passord og ukjent e-post feiler likt) og `proxy/update-session.test.ts:48` (uten sesjon → `/auth/login`). Prod-sjekk 2026-12-10: etter «Logg ut» ble `/courses`, kurssiden og dokumentsiden alle sendt til `/auth/login`, også ved omlasting. |
| FR-3 | Dataisolasjon for alle ressurstyper | **OPPNÅDD** | 17 isolasjonsfiler mot dev med to ekte brukere, for eksempel `isolation/courses.test.ts:142`, `documents.test.ts:330`, `quiz.test.ts`, `weak-points.test.ts`, `qa-calls.test.ts`. Ingen tilgangsdefekt i noen review-runde. |
| FR-4 | Slette kontoen; e-posten kan ikke logge inn; ingen data igjen | **OPPNÅDD** | Testene `isolation/account-delete.test.ts:176` (alle 15 tabeller og Storage tomme, ingen innlogging) og `e2e/account-delete.spec.ts:42`. Prod: spec 7.1 (2026-12-02). Kjente begrensninger i deferred-work: delvis feil, andre enheter inntil `jwt_expiry`. |
| FR-5 | Opprette, gi nytt navn og slette kurs; bekreftelse; kaskade; tomt navn avvises; duplikater tillatt | **OPPNÅDD** | Testene `unit/course-input.test.ts:16` (tomt navn), `isolation/courses.test.ts:88` (duplikat, nytt navn, sletting) og `e2e/a11y.spec.ts:282` (bekreftelsesdialog ved sletting av kurs). Kaskaden via FK, se FR-9. |
| FR-6 | Opplasting av PDF/.txt/.md; > 20 MB eller > 150 sider avvises med grensen; feil type avvises før opplasting | **OPPNÅDD** | Testene `unit/document-limits.test.ts:92, :126, :42` og `isolation/documents.test.ts:171` (> 150 sider avvist, objektet slettet). |
| FR-7 | Tekst per side; skannet PDF flagges og starter ingen jobb; tabeller som tekst, bilder ignoreres | **OPPNÅDD** | Testene `isolation/documents.test.ts:106` (sider 1..N), `:274` (skannet → `unsupported_scanned`) og `unit/segments.test.ts`. Prod-sjekk 2026-12-10: tabelltallene dukket opp i nøkkelbegreper og flashcards, og bildet ble ignorert uten feil. |
| FR-8 | Behandlingsvarsel før første opplasting; ingen innhold til AI før godkjenning; varselet tilgjengelig etterpå | **OPPNÅDD** | Testene `isolation/notice.test.ts:54, :90` (gaten nekter før og slipper gjennom etter godkjenning) og `e2e/core-loop.spec.ts:175` (dialogen vises og godtas). Prod-sjekk 2026-12-10: etter godkjenning vises «Om databehandling» på opplastingssiden, og lenken åpner varselet på nytt. |
| FR-9 | Slette dokument: fil, tekst og materiell; svake punkter og forsøk fjernes fra kursoversikten | **OPPNÅDD** | Testene `isolation/documents.test.ts:599`, `generation.test.ts:2281`, `quiz.test.ts:904` (forsøk og svar), `review.test.ts:307` og `quiz-history.test.ts:375`. |
| FR-10 | Velge detaljnivå og utdataspråk; standardverdiene er standard og oppdaget språk; språket gjelder alt materiell | **OPPNÅDD** | Testene `unit/start-generation.test.ts:410, :436` (lagret valg, ellers oppdaget språk, ellers nb) og `isolation/short-answer.test.ts:869` (jobbens språk styrer). |
| FR-11 | Sammendrag per seksjon; kort/standard/detaljert synlig ulike (~3/6/12); gruppert i dokumentrekkefølge | **DELVIS** | Testene `isolation/generation.test.ts:555` (seksjoner og punkter i rekkefølge) og `unit/ai-gateway.test.ts:450, :512` (målområde og tak). Lengdeforskjellen er ikke målt, og fix-2-1 senket gulvet til 1, se merknad. |
| FR-12 | Nøkkelbegreper; definisjon på høyst to setninger; ingen duplikater; rekkefølge etter første forekomst | **OPPNÅDD** | Testene `unit/key-concepts.test.ts:103` (duplikat fjernes), `:117` (sortert etter laveste kildeside) og `:35–:72` (setningstelling). |
| FR-13 | 15–40 flashcards for 30 sider | **OPPNÅDD** | Testene `unit/flashcards.test.ts:29` og `:53` (15 og 40 godtas, 3 og 70 avvises). Validering i koden: utdata utenfor området avvises. |
| FR-14 | Quiz: flervalg med 1 riktig, 3 distraktorer og forklaring; kortsvar med modellsvar; ≥ 10 spørsmål, ~70 % flervalg | **OPPNÅDD** | Testene `unit/quiz.test.ts:86` (10–20), `:175` (55–85 % flervalg), `:241` (4 alternativer), `:266` og `:273`. Plassering av riktig svar rettet i fix-2-4 (`:310`). |
| FR-15 | Jobbstatus oppdateres uten omlasting; feilårsak og «Prøv igjen»; delresultater beholdes; jobben fortsetter hvis brukeren går | **OPPNÅDD** | Testene `unit/generation-steps.test.ts:660, :710` (oppdateringslogikk), `unit/generation-runner.test.ts:1355` (delvis feil og deretter retry) og `unit/retry-generation.test.ts:82`. Manuell prod-sjekk av studenten 2026-12-10 (vanlig Chrome): listen oppdaterte seg selv steg for steg til «Ferdig!». Bekreftet også manuelt i dev og prod 13.–14.11.2026 under Story 2.2. Den automatiserte kjøringen i headless Edge viste ikke oppdateringen; se merknad. |
| FR-16 | Regenerere én type; bekreftelse; erstatter bare den typen; varsel før redigerte elementer overskrives; quiz-regenerering fjerner svake punkter og beholder poengsum | **OPPNÅDD** | Testene `isolation/regenerate.test.ts:378` (bare sammendrag erstattes), `:451` (ingenting uten bekreftelse) og `isolation/quiz.test.ts:881` (svake punkter borte, forsøk og poengsum beholdt). Prod: spec 5.1 (2026-11-26). Kjent kanttilfelle: et åpent forsøk kan ikke fullføres etter quiz-regenerering (deferred). |
| FR-17 | Hvert element har minst én kildehenvisning til en side som finnes | **OPPNÅDD** | Testene `unit/key-concepts.test.ts:144, :270` (side utenfor området → avvist) og `unit/ai-gateway.test.ts:520` (sideområder begrenset til 1..sidetall). Punkter uten kildeside fjernes (`point_no_source_pages`, fix-2-1). Prod: SM-3, kildehenvisningen riktig i 49 av 50. |
| FR-18 | Åpne kildesiden fra hvert element, for PDF og tekstdokumenter | **OPPNÅDD** | Testene `unit/source-view.test.tsx:206` (åpner på chipens side), `:475` («Vis som tekst» fra `document_pages`) og `e2e/qa.spec.ts:71`. Prod: kildevisningen verifisert i 3.4, 5.4 og 5.5 (iPhone og Android). Begrensning: hele PDF-en lastes ned hver gang (ytelse, deferred). |
| FR-19 | Kvalitetssjekk; uverifiserte elementer vises med merke og lesbar begrunnelse; andelen flaggede logges per jobb | **OPPNÅDD** | Testene `unit/grounding.test.ts:42` (oppdiktet element → uverifisert, med sidetall i begrunnelsen), `unit/material-display.test.ts:125` og `isolation/generation-report.test.ts:222` (andelen lagres på jobben siden Story 7.3). Prod: 7.3-rapporten. |
| FR-20 | Repetisjon per dokument eller kurs; ett kort om gangen med forsiden først; kan avsluttes når som helst og merker lagres | **OPPNÅDD** | Testene `unit/review-session.test.tsx:131, :146` og `isolation/course-review.test.ts`. Prod: kursrepetisjonen i 5.4 (9 av 9 punkter, blant annet «Avslutt midt i økten»). |
| FR-21 | Kunne den / kunne den ikke; et bommet kort kommer tilbake innen 5 kort; nylig bommede kommer først i ny økt | **OPPNÅDD** | Testene `unit/review-queue.test.ts:75, :79` (avstand 5) og `:34` (bommede, nyeste først). Prod: 5.4 («Bommet kort først»). |
| FR-22 | Quiz fra start til slutt med poengsum; delvis riktig teller halvt; hvert svar lagres med en gang | **OPPNÅDD** | Testene `isolation/quiz.test.ts:451, :564` (delvis riktig = halv poeng) og `isolation/short-answer.test.ts:438`. Prod: 3.2 («1 av 4») og 3.3 («1,5 av 5»). |
| FR-23 | Flervalg vurderes med en gang med riktig svar, forklaring og kilde før neste spørsmål; feil svar gir svakt punkt | **OPPNÅDD** | Testene `unit/quiz-session.test.tsx:487` (rekkefølge: dom, alternativer, forklaring, kildechip), `:594` («Neste») og `e2e/core-loop.spec.ts:205` (feil svar → 1 svakt punkt). Prod: 3.2. |
| FR-24 | Kortsvar vurderes av AI (riktig/delvis/feil) på utdataspråket med kilde, innen 10 s; delvis og feil gir svakt punkt | **OPPNÅDD** | Testene `isolation/short-answer.test.ts:884, :869` og `unit/ai-feedback.test.ts:192`. Prod: alle tre verdiktene med kilde (3.3). Tid: 1,4–1,9 s i tre ekte kall, se merknad om tidsavbruddet. |
| FR-25 | Quizforsøk lagres og listes nyeste først med dato og poengsum; trenden i svake punkter siden forrige forsøk | **OPPNÅDD** | Testene `isolation/quiz-history.test.ts:288` (nyeste først) og `:314` (trend). Prod: 5.3 (2026-11-27). |
| FR-26 | Svake punkter per kurs gruppert per dokument; antall vises; lenke til spørsmål og kilde; riktig svar senere fjerner punktet | **OPPNÅDD** | Testene `isolation/weak-points.test.ts:254, :288`, `unit/weak-points-list.test.tsx:170` og `e2e/core-loop.spec.ts:215`. Prod: 3.4 (antallet falt fra 10 til 7). Kanttilfelle: antallet stopper på 1000 (deferred). |
| FR-27 | Quiz med bare svake punkter: alle nåværende i tilfeldig rekkefølge; utilgjengelig når det ikke finnes noen | **OPPNÅDD** | Testene `isolation/weak-points-quiz.test.ts:451` (øyeblikksbildet), `:384` (tilfeldig rekkefølge), `:396` (`AS201` uten svake punkter) og `unit/weak-points-list.test.tsx:155` (knappen er `aria-disabled`). Prod: 5.2. |
| FR-28 | Redigere alle elementtyper, også alternativer, riktig svar og forklaring; merket «redigert av deg»; kilden beholdes | **DELVIS** | Testene `isolation/material-edit.test.ts:352` (`edited_by_user`, kilden beholdt) og `unit/material-edit-dialogs.test.tsx:224, :429`. Prod: 4.1/4.2. Bevisst begrensning: et besvart spørsmål kan ikke redigeres, se merknad. |
| FR-29 | Slette enkeltelementer etter bekreftelse; et slettet spørsmål forsvinner fra quiz og svake punkter | **OPPNÅDD** | Test `isolation/material-edit.test.ts:585`. Prod: 4.2 (fra 10 til 9 spørsmål i quizen, og borte fra svake punkter). |
| FR-30 | Fritt spørsmål om ett dokument; svar bare fra dokumentet på dets oppdagede språk; sier fra når svaret ikke finnes; innen 15 s; bare for dokumenter med uttrukket tekst | **OPPNÅDD** | Testene `unit/ai-qa.test.ts:66`, `unit/qa-ask-action.test.ts:88` (ikke klart → ikke funnet, ingen kall) og `:111` (oppdaget språk). E2E: `e2e/qa.spec.ts:71` steg 4 (ikke i dokumentet). Ekte Claude: 1,7–2,0 s (spec 6). Prod: 6.1/6.2. |
| FR-31 | Svar har kilde og passerer kvalitetssjekken; ustøttet svar vises som uverifisert med begrunnelse; «ikke funnet» uten merke og uten kilde | **OPPNÅDD** | Test `unit/qa-session.test.tsx:111`. E2E: `e2e/qa.spec.ts:71` steg 2 (kilden åpnes) og steg 4. Prod: 6.1. Kjent svakhet: et metaspørsmål om dokumentet ble besvart feil, men merket «Verifisert» (deferred). |
| FR-32 | Oppfølgingsspørsmål bygger på tidligere svar; økten lagres ikke (ny tom økt når brukeren forlater dokumentet eller laster på nytt) | **OPPNÅDD** | E2E: `e2e/qa.spec.ts:71` (steg 3, S5 og S7 omlasting). Testene `unit/qa-session.test.tsx:207, :318` og `unit/ai-qa.test.ts:83`. Prod: 6.1/6.2. |

---

## Merknader til kravene som var eller er delvis oppnådd

**FR-1.** E-post i bruk og passord under 8 tegn er testet mot dev. At passord aldri lagres eller logges i klartekst, har ingen egen test.
- Passord håndteres bare av Supabase Auth, som lagrer en saltet hash (arkitekturen, NFR-4). Appens logger skriver bare id-er (AD-konvensjonen og testene «never logs …» for andre felt).
- Punktet hviler altså på plattformen og konvensjonen, ikke på en egen test. Dette er et hull i evidensen, ikke en kjent feil.

**FR-2.** Generisk feilmelding og omdirigering uten sesjon er testet.
- Selve utloggingen, altså at «Logg ut» avslutter sesjonen og at en ny forespørsel til `/courses` blir sendt til login, har ingen automatisert test. Det står som en åpen oppføring i `deferred-work.md` («Add an automated test that logout ends the session»).
- Spec 1.1 planla en manuell sjekk («logout redirect»), men resultatet er ikke registrert.
- **Prod-sjekk 2026-12-10 (bekreftet):** «Logg ut» sendte til `/auth/login`, og ingen `auth-token`-cookie var igjen. Nye forespørsler til `/courses`, kurssiden og dokumentsiden endte alle på `/auth/login`, også etter omlasting, og kursnavnet ble ikke vist. Den automatiserte testen i `deferred-work.md` mangler fortsatt.

**FR-7.** Sidekoblingen og flaggingen av skannede PDF-er er testet. At tabeller blir tekst og bilder ignoreres, har verken test eller registrert sjekk; det hviler på hvordan `unpdf` trekker ut tekst.
- `deferred-work.md` nevner også at dokumenter lastet opp før Story 1.5 mangler `detected_language`, og at gamle skannede PDF-er står som `ready`. Det gjelder bare data fra før 2026-11-11.
- **Prod-sjekk 2026-12-10 (bekreftet):** en syntetisk PDF på 3 sider ble lastet opp, med en tabell med linjer på side 2 og et bilde uten tekst på side 3.
  - Den ble «Klar» med 3 sider.
  - Tallene som bare står i tabellen (7 TB, 215 PB, 18 TB, LTO-9, 10 000 år, 500 år, 30 år) dukket opp i nøkkelbegrepene og flashcardene, med kilde s. 2 og merket «Verifisert». Sammendraget og quizen inneholdt ingen av tabelltallene, men det sier ikke noe om uttrekket.
  - Bildet ble ignorert: genereringen fullførte uten feil, og ingen elementer handler om figuren. Det eneste treffet på «figur» var filnavnet.

**FR-8.** Gaten er testet på serversiden, og dialogen er testet i e2e.
- At «Om databehandling» fortsatt kan nås fra opplastingsskjermen etter godkjenning, har ingen test. Den manuelle sjekken i spec 1.3 har ikke registrert noe resultat.
- `deferred-work.md` har en åpen oppføring om at UI-delen av FR-8 kan gå i stykker uten at noen test feiler (Story 1.3 review V1).
- **Prod-sjekk 2026-12-10 (bekreftet):** varselet åpnet seg av seg selv ved første besøk på opplastingssiden og ble godtatt. Ved et nytt besøk åpnet det seg ikke av seg selv, men lenken «Om databehandling» var synlig og åpnet varselet på nytt (429 tegn tekst). Det lukket seg med «Lukk», og filfeltet var aktivt.

**FR-11.** At kort, standard og detaljert gir synlig ulik lengde (~3/6/12), er ikke målt med ekte kjøringer. Bare målområdet (±50 %) og taket er testet.
- Etter fix-2-1 er gulvet 1 punkt per seksjon, ifølge produkteiers beslutning 2026-12-03. Det er en bevisst avvikelse fra minimumet i Story 2.1.
- `deferred-work.md` registrerer også at antallet punkter på referansedokumentet falt fra 63 til 28–30 etter fixen. Det er ikke undersøkt om det skyldes færre seksjoner eller færre punkter per seksjon.

**FR-15.** Feilårsak, «Prøv igjen», delresultater og logikken for gjenopptak er testet.
- At statusen oppdateres *uten manuell omlasting* (Realtime), er bare testet på logikknivå (`generation-steps.test.ts`).
- E2E-testen tillater uttrykkelig en omlasting som reserve (`core-loop.spec.ts:197–201`).
- Den manuelle sjekken i spec 2.2 («watch the steps update without reload») har ikke registrert noe resultat.
- **Automatisert prod-kjøring 2026-12-10 (Claude, headless Edge):** skriptet trykket «Lag studiemateriell» og leste fremdriftslisten hvert sekund i 280 s uten å laste siden på nytt.
  - Listen sto hele tiden på «Studiemateriellet lages nå. Sammendrag — pågår», og resten av stegene sto på «venter».
  - Jobben ble likevel fullført, inkludert kvalitetssjekken. Da skriptet åpnet materialsidene, fantes alt materiellet, og nøkkelbegrepene var merket «Verifisert».
  - Linjen «Vi får ikke oppdatert fremdriften automatisk. Last siden på nytt.» ble ikke vist, og nettleseren rapporterte ingen sidefeil.
- **Manuell prod-sjekk 2026-12-10 (studenten, vanlig Chrome på Windows, egen konto) (bekreftet):** et nytt dokument på 2 sider ble lastet opp, og studenten trykket «Lag studiemateriell» uten å laste siden på nytt.
  - Fremdriftslisten oppdaterte seg selv steg for steg, dokumentert med skjermbilder underveis: først med Sammendrag, Nøkkelbegreper og Flashcards ferdige og Quiz pågår, deretter med alle fem stegene ferdige.
  - Den endte med «Ferdig! Du har 10 kort og 10 spørsmål klare.».
  - Linjen om at oppdateringen ikke virker, ble ikke vist.
- **Tidligere manuell bekreftelse:** studenten testet live-oppdatering uten omlasting i både dev og prod 13.–14.11.2026 under Story 2.2. Dette er logget i statusdokumentet fra rådgivningssamtalen, ikke i repoet, og er derfor ikke registrert i spec 2.2.
- **Konklusjon:** funnet i headless Edge regnes som et utslag av testmiljøet. Årsaken er ikke undersøkt og har lav prioritet.
- E2E-testen har en innebygd reserve med omlasting (`core-loop.spec.ts:197`). Den ville derfor ikke fanget en ekte feil i live-oppdateringen.

**FR-28.** Redigering er fullt implementert for ubesvarte elementer. Et spørsmål som er besvart, kan ikke redigeres (`55000`, «Besvart — kan ikke redigeres»). Det er en bevisst beslutning i Story 4.1, unntaket i AD-9, for å ikke endre fasiten bak eksisterende svar.
- Kravteksten sier «any … Question», så dette er en dokumentert innskrenkning, verifisert i prod 2026-11-25.

## Andre merknader (påvirker ikke vurderingen)

- **FR-24:** kravet er 10 s, men tidsavbruddet i koden er 15 s (`FEEDBACK_LIMITS`). Målte svartider er 1,4–1,9 s, så kravet holdes i praksis, men koden håndhever det ikke ved 10 s.
- **FR-30:** tidsavbruddet for Q&A er 30 s, mot kravet om 15 s. Målt var 1,7–2,0 s. Bare norsk og engelsk finnes som dokumentspråk (deferred).
- **FR-6 sammen med NFR-1/NFR-10:** dokumenter på 150 sider tillates, men bryter tids- og kostnadsmålene. På slike dokumenter feiler også nøkkelbegrepene med `invalid_output`. Dette er akseptert av produkteier 2026-12-03 og er en NFR-begrensning, ikke et brudd på FR-6.

---

## Samlet konklusjon

| Vurdering | Antall | FR |
|---|---|---|
| **OPPNÅDD** | 29 | FR-2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 29, 30, 31, 32 |
| **DELVIS OPPNÅDD** | 3 | FR-1, 11, 28 |
| **IKKE BEKREFTET** | 0 | — |

**Hvorfor kravene er delvis oppnådd:**
- **Hull i evidensen, ingen kjent feil:** FR-1. Lagring av passord i klartekst hviler på Supabase Auth og har ingen egen test. Punktet var ikke med i prod-sjekken.
- **Bevisste og dokumenterte innskrenkninger:** FR-11 (punktgulv 1, lengdeforskjellen ikke målt) og FR-28 (besvarte spørsmål kan ikke redigeres).

**Bør noe rettes før fristen 15.12?** Nei. Ingenting må rettes.

1. **Valgfritt:** én liten e2e- eller isolasjonstest for utlogging (FR-2). Den finnes allerede som oppføring i `deferred-work.md`.
2. **FR-11 og FR-28 bør ikke «rettes».** De er bevisste beslutninger. De bør nevnes som kjente innskrenkninger i rapporten, med henvisning til fix-2-1 og Story 4.1.

---

## Prod-sjekk 2026-12-10

**Hva som ble gjort:**
- Claude styrte en headless nettleser (Microsoft Edge via Playwright) mot prod (`aistudybuddy-plum.vercel.app`), med en ny, midlertidig testkonto opprettet for formålet. Studenten godkjente dette 2026-12-10.
- Dette er en automatisert sjekk utført av Claude, ikke en manuell sjekk utført av studenten.
- Test-PDF-en var syntetisk: 3 sider om langtidslagring, med en tabell på side 2 og et bilde på side 3.
- Det ble ikke lastet opp noe reelt dokumentinnhold.

**Kjøringer:**

| Kjøring | Hva skjedde | Generering |
|---|---|---|
| 1 | Stoppet på en selektorfeil i skriptet etter opplastingen | Ingen |
| 2 | Stoppet på en selektorfeil etter at genereringen var startet | Startet; kontoen ble slettet midt i jobben, og jobben stoppet da av seg selv (AD-10) |
| 3 | Fullført; resultatene over kommer herfra | Én full generering med ekte Claude |

- Godkjenningen gjaldt én generering. Kjøring 2 startet en ekstra jobb som ble avbrutt. Kostnaden er ikke målt, men en full generering av et dokument på 30 sider koster omtrent 0,02 USD (fix-2-1), så dette er av samme størrelsesorden eller mindre.
- Alle tre testkontoene ble slettet gjennom appens egen «Slett kontoen», og toasten «Kontoen din og alt innholdet er slettet.» ble vist hver gang.

**Studentens manuelle FR-15-sjekk (utført av studenten, ikke av Claude):**
- 2026-12-10, studentens egen konto, vanlig Chrome på Windows, mot prod.
- Studenten lastet opp et nytt dokument på 2 sider, trykket «Lag studiemateriell» og lastet ikke siden på nytt.
- Fremdriftslisten oppdaterte seg selv steg for steg, dokumentert med skjermbilder underveis.
- Den endte med «Ferdig! Du har 10 kort og 10 spørsmål klare.». Linjen om at oppdateringen ikke virker, ble ikke vist.
- Claude har bare ført resultatet inn her, slik studenten rapporterte det.

**Opprydning:** en read-only-spørring mot prod etterpå ga 0 testbrukere (`fr-check-%@aistudybuddy-test.dev`), 0 testkurs, 0 testdokumenter og 0 Storage-objekter for testfilen.

