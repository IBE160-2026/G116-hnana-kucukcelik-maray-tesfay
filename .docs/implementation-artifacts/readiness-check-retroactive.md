# Implementation readiness-sjekk (retroaktiv)

> **Merknad: denne sjekken ble kjørt i etterkant, 09.12.2026, etter at all implementasjon var ferdig.** Den er ikke en reell sjekk før implementasjonen. Readiness-gaten i BMad (`.claude/skills/bmad-sprint-planning/references/readiness-gate.md`) skal kjøres før sprint-planleggingen. `sprint-status.yaml` ble generert 27.10.2026, men ingen dom fra gaten ble logget noe sted. Denne sjekken er kjørt for å ha et dokumentert og datert resultat å vise til. Den bruker også fasiten fra implementasjonen som et empirisk sjekkpunkt. Det gjør at den ser ting en ekte sjekk før implementasjonen ikke kunne sett.

**Dato:** 2026-12-09
**Kjørt av:** Claude Code (Claude Opus 5.5), etter oppdrag fra studenten
**Gate:** `readiness-gate.md` (bmad-sprint-planning), kjørt alene som leveranse
**Verdikt:** **CONCERNS**

---

## 1. Hva som ble vurdert

**Planleggingsartefakter.** De ligger i `.docs/planning-artifacts/`, og hver er identifisert ut fra hva den inneholder:

| Artefakt | Fil | Rolle |
|---|---|---|
| Product brief | `product-brief.md` | Fase 1, intensjon |
| PRD | `prds/prd-ai-study-buddy-2026-10-16/prd.md`, med `review-rubric.md` og `reconcile-product-brief.md` | Fase 2: FR-1–FR-32, NFR-1–NFR-12 og leveransenivåene T1/T2/T3 |
| UX | `ux-designs/ux-ai-study-buddy-2026-10-19/DESIGN.md` og `EXPERIENCE.md`, med valideringsrapport, reviews og mockups | Fase 2, UX-DR1–UX-DR20 |
| Arkitektur | `architecture/architecture-ai-study-buddy-2026-10-19/ARCHITECTURE-SPINE.md`, med tre reviews | Fase 3: AD-1 til AD-15 |
| Epics og stories | `epics.md` (`status: final`) | Fase 3: 7 epics og 28 stories, kravinventar og FR-dekningskart |

`project-context.md` finnes ikke. Den er bare anbefalt, og ingen story er avhengig av den.

**To tilstander.** Planleggingsdokumentene ble endret underveis, så de er vurdert i to tilstander:
- **Ved start:** slik de lå i commit `02330be` (27.10.2026, Story 1.1).
- **I dag:** `git diff 02330be HEAD` på `.docs/planning-artifacts/` gir 4 filer, 36 linjer lagt til og 20 fjernet. Alle endringene er daterte presiseringer med henvisning til spec-en.

**Empirisk grunnlag.** 28 story-specs og 2 fix-specs i `.docs/implementation-artifacts/`. Fra dem er brukt beslutningslister, implementasjonsnotater, Review Triage Log og arkitekturunntak.

**Begrensninger i metoden:**
- Kravinventaret, dekningskartet og epic-listen i `epics.md` er lest i sin helhet.
- For de enkelte storyene er overskriftene og alle henvisninger mellom storyer lest, men ikke hvert akseptansekriterium ord for ord.
- PRD-en og arkitekturen er lest målrettet, på de stedene funnene gjelder.

---

## 2. Vurdering mot gatens fire kriterier

### 2.1 Sporbarhet begge veier: OK

- **Fra krav til stories:** alle FR-1–FR-32 er kartlagt til epics i «FR Coverage Map» i `epics.md`. NFR-ene er knyttet til epics, enten som «Also»-linjer eller som egne stories: NFR-5 er Story 5.5, NFR-6 er Story 7.2, og NFR-8 er Story 7.3. Det samme gjelder UX-DR1–UX-DR20 og AD-1 til AD-15. Ingen krav står uten en story.
- **Fra stories til krav:** alle 28 stories viser til FR, NFR eller UX-DR.
  - De to fiksene, `spec-fix-2-1` og `spec-fix-2-4`, står ikke i `epics.md`. De er feilrettinger på eksisterende stories (2.1 og 2.4). De er sporet til `deferred-work.md` (#16 og #49) og til en observasjon studenten gjorde, så de er ikke foreldreløse funksjoner.

### 2.2 Epics gir brukerverdi, uten avhengigheter fremover: OK

- Hver epic er formulert som noe studenten kan gjøre, for eksempel «A student can …».
- Alle henvisninger mellom storyer peker bakover:
  - 5.4 viser til 3.1;
  - 5.5 viser til 2.6;
  - 1.5 lagrer `detected_language` «for later use», men uten å være avhengig av en senere story.
- Rekkefølgen T1 → T2 → T3 er eksplisitt, og Epic 7 er merket «cut first».

### 2.3 Arkitektur- og UX-beslutninger er dokumentert: delvis (CONCERNS)

De fleste beslutningene storyene bygger på, er dokumentert i AD-1 til AD-15 og i UX-DR-listen. Noen få var åpne ved start, men de var **eksplisitt merket** som utsatt, i «Deferred items that touch stories» i `epics.md`:
- Realtime eller polling. Avgjort i Story 2.2: Realtime.
- Teksten i behandlingsvarselet (`[PENDING]`).
- Kostnadsmålingen og valget mellom Haiku og Sonnet.

Etter gatens regel er dette ikke hull, siden de var dokumentert som åpne. Hullene er funnene i kapittel 3.

### 2.4 Konflikter mellom artefakter blir løftet frem: delvis (CONCERNS)

- **Én konflikt var løftet frem ved start:** FR-31 («every Answer carries at least one Source Reference») mot «svaret finnes ikke i dokumentet». `EXPERIENCE.md` merket den `[OPEN: … PRD wording to adjust when Q&A is built]`. Den ble løst i Story 6, Beslutning 6, og PRD-en ble oppdatert 01.12.2026.
- **To konflikter var ikke løftet frem.** De dukket først opp i implementasjonen. Se funn K1 og K2.

---

## 3. Funn: beslutninger som i praksis manglet, eller som var i konflikt

Alle funnene under ble løst under arbeidet. Hver løsning er dokumentert, enten som en beslutning i spec-en, et arkitekturunntak eller en PRD-endring. Ingen av dem krevde `bmad-correct-course`. Funnene er sortert etter hvor mye de ville påvirket en utvikler som bare hadde planen fra oktober.

### Konflikter i planen som ikke var løftet frem

**K1. FR-28 mot AD-9: fasiten før svar.** *Middels.*
- FR-28 krever at studenten kan redigere «options, correct answer and explanation».
- AD-9 sa ved start: «Correct options and model answers are sent to the client only after the answer is submitted.»
- Begge kan ikke oppfylles uten et unntak, og planen sa ikke hvordan det skulle løses.
- *Løst i Story 4.1:* unntaket `question_edit_detail` ble lagt inn i AD-9, og et besvart spørsmål kan ikke redigeres (`55000`). Se `spec-4-redigere-og-slette-studiemateriell.md`.

**K2. FR-30: språket i svaret mot kvalitetssjekken.** *Middels.*
- PRD-en ved start sa at svaret skulle være «in the Document's Output Language».
- Kvalitetssjekken (FR-31, FR-19) sammenligner svaret med dokumentteksten. Q&A skal også virke før det er generert noe.
- *Løst i Story 6, Beslutning 2:* svaret gis på dokumentets oppdagede språk. FR-30 og `EXPERIENCE.md` ble oppdatert.

### Arkitekturregler som var for snevre eller ikke stemte

**A1. AD-3: hvem som får bruke den privilegerte klienten.** *Middels.*
- Ved start sa AD-3 «Only two places import it» (`features/generation` og `features/account`).
- Kortsvar med AI-tilbakemelding (Story 3.3) trengte RPC-er som bare `service_role` kan kalle.
- *Løst i Story 3.3:* et avgrenset tredje sted, `features/quiz` (to filer og tre RPC-er), ble lagt inn i AD-3.

**A2. AD-6: tidsvakten og grensen for nye forsøk.** *Lav.*
- Planen hadde en tidsvakt på 60 s og ingen grense for «Prøv igjen».
- Review av Story 2.2 viste at ubegrensede nye forsøk gir ubegrensede betalte Claude-kall (B2 i triage-loggen).
- *Løst i Story 2.2:* tidsvakten ble satt til 90 s og retry begrenset til 3. AD-6 og `epics.md` ble oppdatert.

**A3. AD-7: kilden til andelen flaggede elementer per jobb (FR-19).** *Lav.*
- Arkitekturen sa at `ai_calls` var kilden. I koden fantes andelen bare som en loggline.
- Oppdaget i Story 7.3.
- *Løst i Story 7.3, Beslutning 1:* to kolonner ble lagt til på jobbraden, og AD-7 ble oppdatert.

**A4. AD-7 og FR-11: for streng validering av sammendrag.** *Middels, merket i prod.*
- AD-7 sa «never saved partially», og AD-8 sa at output som ikke består valideringen, gjør at hele kallet feiler.
- Sammen med punktminimumet per detaljnivå i FR-11 ga dette 4 av 5 feilede kjøringer på et tekstrikt dokument på 30 sider.
- *Løst i `spec-fix-2-1` (produkteiers beslutning 03.12.2026):* sammendrag repareres i stedet for å forkastes. Unntaket står i AD-8, og punktgulvet er 1.

### Krav planen ikke nevnte

**U1. Plasseringen av riktig svaralternativ.** *Middels, påvirket kvaliteten i prod.*
- FR-14 krevde «exactly one correct option, 3 distractors». Verken planen eller arkitekturen sa noe om rekkefølgen på alternativene.
- Claude plasserte riktig svar systematisk tidlig. I prod var fordelingen før fiksen 49/19/10/2, med χ² 63,3 (n = 80).
- *Løst i `spec-fix-2-4`:* alternativene blandes med Fisher–Yates etter validering, og det ble lagt til to regler i prompten.

**U2. Teknisk risiko i kildevisningen (FR-18, AD-5).** *Lav.*
- Planen valgte `react-pdf` 11.0.0, men det var ikke prøvd sammen med Turbopack.
- Den forutsatte også at Range-forespørsler mot Storage skulle virke, men det gjør de ikke.
- *Løst i Story 2.6:* en empirisk spike før spec-en ble frosset, faste versjoner, og at hele PDF-en lastes ned (akseptert som utsatt arbeid).
- Senere manglet det polyfills for Chrome 138, rettet 01.12.2026. Det var en kompatibilitetsfeil, ikke et hull i planen.

**U3. NFR-1/NFR-10 for store dokumenter.** *Lav, akseptert begrensning.*
- Planen målte og la budsjett for et dokument på 30 sider. Dokumenter på 150 sider er tillatt (FR-6), men bryter NFR-1/NFR-10 på grunn av Haikus pris for lang kontekst.
- Nøkkelbegreper feiler også med `invalid_output` på slike dokumenter.
- Begge er registrert som aksepterte begrensninger (`b477f90`).

### Hva som ikke er funn

- **Produktbeslutninger tatt per story.** Mange specs inneholder beslutninger tatt av studenten, for eksempel om tekster, plassering, tolkninger og grenser. Det er forventet i BMad-flyten: spec-steget er stedet der slike detaljer avgjøres og skrives ned. Utvikleren måtte ikke finne dem på uten dokumentasjon.
- **Kjøretidsfeil.** Feil som bfcacheId/cacheComponents-feilen i repetisjonen (30.11) er implementasjonsfeil, ikke hull i planen.

---

## 4. Verdikt

**CONCERNS.** Planen fra oktober var implementerbar, men med kjente hull.

**Hvorfor ikke FAIL:**
- Sporbarheten er fullstendig begge veier.
- Epicene gir brukerverdi og har ingen avhengigheter fremover.
- Det som var åpent, var for det meste eksplisitt merket som utsatt.
- Alle 28 stories og de to fiksene ble levert, gjennomgått og verifisert i prod uten noen `bmad-correct-course`.

**Hvorfor ikke PASS:**
- To konflikter i planen var ikke løftet frem: K1 (FR-28 mot AD-9) og K2 (språket i FR-30).
- Fire arkitekturregler måtte justeres underveis (A1–A4).
- Ett kvalitetskrav manglet helt (U1), og det påvirket prod.

En gate kjørt i oktober ville trolig ha fanget K1, K2 og A1, fordi de kan leses direkte ut av dokumentene. A2–A4 og U1–U3 ville den neppe ha fanget, fordi de først ble synlige gjennom gjennomgang, måling eller bruk.

**Hvordan hullene ble håndtert:** ved hjelp av per-story-specs med eksplisitte beslutninger, og ved at planleggingsdokumentene ble oppdatert med daterte henvisninger. `git diff 02330be HEAD -- .docs/planning-artifacts` viser alle endringene.

| Funn | Alvorlighet | Hvor hullet lå | Løst i | Ville en gate i oktober trolig ha fanget det? |
|---|---|---|---|---|
| K1 | Middels | PRD FR-28 mot AD-9 | Story 4.1 | Ja |
| K2 | Middels | PRD FR-30 mot FR-31/FR-19 | Story 6, B2 | Ja |
| A1 | Middels | AD-3 | Story 3.3 | Trolig |
| A4 | Middels | AD-7/AD-8 og FR-11 | fix-2-1 | Nei, viste seg ved måling |
| U1 | Middels | FR-14 og AD-7 | fix-2-4 | Mulig, men usikkert |
| A2 | Lav | AD-6 | Story 2.2 | Mulig |
| A3 | Lav | AD-7 | Story 7.3 | Nei, gjaldt forholdet mellom kode og arkitektur |
| U2 | Lav | AD-5 | Story 2.6 | Delvis: risikoen, ikke utfallet |
| U3 | Lav | NFR-1/NFR-10 og FR-6 | Akseptert | Delvis |

Den siste kolonnen er en vurdering i etterkant, ikke en målt størrelse.
