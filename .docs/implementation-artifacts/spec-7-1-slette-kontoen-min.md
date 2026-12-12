---
spec: spec-7-1-slette-kontoen-min
stories: ["7.1 Slette kontoen min"]
epic: 7
status: done
baseline_commit: '093a388'
version: v1
frs: [FR4]
ads: [AD-3, AD-10, AD-15]
ux: [UX-DR17, UX-DR18]
---

# Story 7.1 — Slette kontoen min

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## 1. Formål og omfang

Som student vil jeg slette kontoen min og alt i den selv, slik at jeg har kontroll over dataene mine.

**Omfang (AC-grunnlaget fra epics.md, Story 7.1):**
- **Sletting:** en innlogget student velger «Slett kontoen» og bekrefter i et `AlertDialog` ved å skrive inn e-postadressen sin. `deleteAccount` i `features/account` sletter først alle studentens Storage-objekter og deretter auth-brukeren med admin-klienten (`lib/supabase/admin.ts`). Databasekaskaden fjerner så alle rader (FR4, AD-3, AD-10).
- **Etterpå:** innlogging med den e-postadressen feiler, og ingen av brukerens data kan hentes (FR4). En test bekrefter at ingen rader og ingen Storage-objekter er igjen for den slettede `user_id`.

**Fakta fra kartleggingen (2026-12-02, skrivebeskyttede spørringer mot dev):**
- **Kaskaden er komplett.** Alle 15 tabeller i `public` har `user_id` med `ON DELETE CASCADE` mot `auth.users`: `ai_calls`, `courses`, `document_pages`, `documents`, `flashcard_marks`, `flashcards`, `generation_jobs`, `key_concepts`, `profiles`, `question_answers`, `question_skips`, `questions`, `quiz_attempt_questions`, `quiz_attempts`, `summary_points`. Ingen tabell må ryddes for hånd.
- **Storage kaskaderes ikke.** `storage.objects` har ingen fremmednøkkel til `auth.users`. Filene i bøtta `documents` (`{userId}/{documentId}/…`) må derfor slettes eksplisitt først. Det gjelder også filer uten `documents`-rad, fra mislykkede registreringer.
- **Brukeren kan ikke slette seg selv.** `authenticated` har ikke `DELETE` på `auth.users`, og `auth`-skjemaet er ikke eksponert. Admin-API-et (`auth.admin.deleteUser`) med secret-nøkkelen kreves.

**Ingen migrasjon, ingen ny RPC og ingen ny rute.** Rutetallet forblir 16 (Beslutning 1).

## 2. Beslutninger

**Beslutning 1 (menneskelig; plassering i UI):** «Slett kontoen» ligger i `components/app-header.tsx`, ved siden av `ThemeSwitcher` og `LogoutButton`, og åpner `AlertDialog` direkte. Det kommer ingen ny side og ingen ny rute, og rutetallet i strukturtestene (`mobile-layout`, `mobile-e2e-structure`) forblir 16.

**Beslutning 2 (menneskelig; etter sletting):**
- Sesjonscookien tømmes, og brukeren havner på `/auth/login`.
- En tydelig toast vises: «Kontoen din og alt innholdet er slettet.»
- Toast-mønsteret er det samme som ellers i appen (Story 2.2 bruker `toast(…)` fra `sonner`; `Toaster` ligger i rotlayouten).

**Beslutning 3 (menneskelig; delvis feil):**
- Det bygges ingen egen gjenopprettingslogikk. Begge stegene, Storage-sletting og `deleteUser`, er trygge å kjøre på nytt.
- En handling som feiler, viser en generisk feilmelding, og knappen kan brukes igjen («Prøv igjen»-mønsteret).
- Restrisikoen er smal. Feiler `deleteUser` etter at filene er slettet, står kontoen med dokumenter uten filer til neste forsøk. Dette føres i `deferred-work.md` som kjent, akseptert begrensning.

**Beslutning 4 (avgjort av koordinatoren; admin-klienten):** `tests/security/admin-imports.test.ts` utvides til å tillate admin-klienten i nøyaktig den nye filen `features/account/delete-account-action.ts`, slik den allerede gjør for `features/generation` og de to quiz-filene. Det er det AD-3 allerede sier («`features/account`, to delete the user's Storage objects and then the auth user»).

**Beslutning 5 (avgjort av koordinatoren; e-posten sjekkes på serveren):**
- Server Action sjekker selv, før noe slettes, at den innsendte e-posten matcher e-posten fra `supabase.auth.getUser()`, trimmet og uten forskjell på store og små bokstaver. Den stoler ikke bare på klientens sjekk.
- `userId` hentes alltid fra sesjonen, aldri fra klienten.

**Beslutning 6 (avgjort av koordinatoren; jobber som kjører):** en generering som kjører i `after()` når kontoen slettes, stopper stille fordi jobbraden er borte (AD-6). En `ai_calls`-skriving fra den feiler mykt på fremmednøkkelen og fanges av den eksisterende loggingen `ai_call_log_failed`. Det samme gjelder en Q&A-reservasjon som fullføres etter slettingen (`finish_qa_call` gir `P0002`, som logges). Dette er forventet og ufarlig, og krever ingen kodeendring.

**Beslutning 7 (menneskelig, U1; e-posten vises i dialogen):**
- Når dialogen åpnes, henter den studentens e-post med nettleserklienten (`createClient().auth.getUser()`) og viser «Skriv inn {e-post} for å bekrefte».
- «Slett kontoen» aktiveres først når den innskrevne teksten stemmer med e-posten, trimmet og uten forskjell på store og små bokstaver.
- Serveren sjekker uansett (Beslutning 5).

## 3. Avvik fra AC-ens ordlyd

Ingen.

## 4. Akseptansekriterier (Gherkin)

```gherkin
Gitt en innlogget student
Når studenten velger «Slett kontoen» i headeren og bekrefter i AlertDialog-en ved å skrive inn e-postadressen sin
Og dialogen viser e-postadressen og aktiverer knappen først når den innskrevne teksten stemmer (Beslutning 7)
Så sjekker deleteAccount på serveren at e-posten stemmer med sesjonens bruker (trimmet, uten forskjell på store og små bokstaver)
Og sletter først alle studentens Storage-objekter under {userId}/, deretter auth-brukeren med admin-klienten, og databasekaskaden fjerner alle rader (FR4, AD-3, AD-10)
Og sesjonscookien tømmes, studenten havner på /auth/login, og toasten «Kontoen din og alt innholdet er slettet.» vises

Gitt en innsendt e-post som ikke stemmer med sesjonens bruker
Når deleteAccount kjøres
Så slettes ingenting, og dialogen viser en norsk feilmelding

Gitt at Storage-slettingen eller deleteUser feiler
Når deleteAccount kjøres
Så vises en generisk norsk feilmelding i dialogen, og et nytt forsøk kjører begge stegene trygt på nytt (Beslutning 3)

Gitt en slettet konto
Når noen prøver å logge inn med den e-postadressen
Så feiler innloggingen, og ingen av brukerens data kan hentes (FR4)
Og en test bekrefter at ingen rader i de 15 tabellene og ingen Storage-objekter er igjen for den slettede user_id

Gitt en skjerm på 360 px bredde
Når en side med headeren vises
Så får «Slett kontoen» plass uten horisontal scrolling, og zoom er ikke deaktivert (NFR5, mobile-layout)
```

</frozen-after-approval>

## 5. Teknisk utforming

**5.1 Server Action (`features/account/delete-account-action.ts`, `"use server"`, ny fil).** `deleteAccount(email: string): Promise<{ ok: true } | { ok: false; error: string }>`. I denne rekkefølgen:
1. **Valider inndata** med zod: en streng på 1–320 tegn etter trim, uten U+0000. Ellers `MESSAGE_GENERIC`, og ingenting kjøres.
2. **Hent brukeren:** `createClient()` (brukersesjonen), så `auth.getUser()`.
   - Retryable fetch-feil gir `MESSAGE_GENERIC`.
   - Ingen bruker gir «Du må logge inn på nytt.» (`MESSAGE_SESSION_GONE`).
3. **Sjekk e-posten** (Beslutning 5): `normalise(input) === normalise(user.email)`, med trim og små bokstaver. Mangler `user.email`, eller stemmer den ikke, returneres `MESSAGE_EMAIL_MISMATCH` («E-postadressen stemmer ikke med kontoen din.») uten å slette noe.
4. **Slett Storage-objektene** med `createAdminClient()`:
   - List alle objekter under prefikset `{userId}`, rekursivt og med sideinndeling. En mappe har `id === null`.
   - Fjern objektene i batcher, med samme grenser som `features/documents/cleanup.ts` (`LIST_PAGE_SIZE` og `REMOVE_BATCH_SIZE`, gjenbrukt eller eksportert).
   - List prefikset på nytt etterpå. Er det ikke tomt, eller feiler noen listing eller sletting, avbrytes det med `MESSAGE_GENERIC`, og `deleteUser` kjøres ikke.
   - Prefikset bygges bare av `userId` fra sesjonen.
5. **Slett brukeren:** `admin.auth.admin.deleteUser(userId)`, som standard en hard sletting (ikke `shouldSoftDelete`). Feil gir `MESSAGE_GENERIC`.
6. **Tøm sesjonscookien:** `supabase.auth.signOut({ scope: "local" })` med brukersesjonsklienten.
   - Etter det orkestratoren vet, kaller supabase-js `/logout` også med `scope: "local"`. For en bruker som allerede er slettet, gir det trolig 401, 403 eller 404, som klientbiblioteket ignorerer før det fjerner sesjonen lokalt, og cookien tømmes via cookie-adapteren til `@supabase/ssr` (`setAll`).
   - Dette er ikke verifisert. Det bekreftes i oppgave 4: etter `deleteAccount` skal sesjonscookien i den mockede klienten være tømt.
   - Viser det seg at cookien ikke tømmes, må den slettes eksplisitt i action-en. Det er en implementasjonsdetalj, ikke en ny beslutning.
   - En feil her logges, men gir likevel `{ ok: true }`: kontoen er slettet, og klienten navigerer bort uansett.
7. **Returner** `{ ok: true }`.

Logging skjer bare med id-er og utfall (`account_delete_started`, `account_storage_removed { count }`, `account_deleted`, `account_delete_failed { step, code }`). E-postadressen logges aldri.

Steg 4 og 5 er trygge å kjøre på nytt (Beslutning 3):
- En ny listing finner bare det som er igjen.
- Er `deleteUser` allerede utført, finnes ikke sesjonens bruker lenger. Steg 2 gir da «Du må logge inn på nytt.», og klienten bør sende brukeren til `/auth/login` (5.2).

**5.2 UI (`features/account/components/delete-account-dialog.tsx`, klient, ny fil), montert i `components/app-header.tsx`.**
- **Utløser:** knappen «Slett kontoen», `variant="ghost"` eller `"outline"` og `size="sm"`, ved siden av `ThemeSwitcher` og `LogoutButton`. Den skal få plass ved 360 px (se U4).
- **Dialogen:**
  - **Tittel:** «Slette kontoen din?»
  - **Beskrivelse:** «Alle kurs, dokumenter, opplastede filer, studiemateriell og quizresultater slettes for godt. Dette kan ikke angres.»
  - **Inndata** (Beslutning 7): når dialogen åpnes, hentes e-posten med nettleserklienten. Mens den lastes, vises «Henter e-postadressen …» og knappen er `aria-disabled`.
    - Feiler oppslaget, vises «Noe gikk galt. Prøv igjen.» og knappen forblir `aria-disabled`. Dialogen kan lukkes og åpnes på nytt.
    - Ellers vises et `Input` med `Label` «Skriv inn {e-post} for å bekrefte», `type="email"` og `autoComplete="off"`.
  - **Knapper:** «Avbryt» og «Slett kontoen». Bekreftelsesknappen er `aria-disabled` til den innskrevne teksten stemmer med e-posten (trimmet, uten forskjell på store og små bokstaver), og mens slettingen pågår, da med teksten «Sletter …». Feltet er da `readOnly`.
- **Feil:** feilmeldingen vises inline under feltet med `role="alert"`. Dialogen forblir åpen, og knappen virker igjen.
- **Suksess** (Beslutning 2): `toast("Kontoen din og alt innholdet er slettet.")`, deretter `router.replace("/auth/login")` og `router.refresh()`. `Toaster` ligger i rotlayouten og overlever klientnavigeringen (se U2).
- **«Du må logge inn på nytt.»:** også her navigerer klienten til `/auth/login` etter å ha vist meldingen.
- **Hindring av dobbel sending:** en `useRef`, som i `LogoutButton` og slettedialogen for kurs.
- **Stil:** samme stil som `features/courses/components/delete-course-dialog.tsx`, med `AlertDialog` fra shadcn. Meldingene ligger i `features/account/notice.ts` eller en ny `features/account/delete-messages.ts`.

**5.3 `components/app-header.tsx`:** forblir en serverkomponent uten dataoppslag. Den monterer bare klientkomponenten, slik den gjør med `LogoutButton`. Grunnen er at headeren ligger utenfor `<Suspense>` på flere sider, og under `cacheComponents` kan den ikke lese brukerdata der.

**5.4 Ingen endring i database, RLS eller grants.** Kaskaden er komplett (del 1).

## 6. Oppgaver

1. **Server Action** (5.1) med meldinger, og enhetstester med mocket klient og admin-klient:
   - rekkefølgen e-postsjekk → Storage → `deleteUser` → `signOut`;
   - en e-post som ikke stemmer, sletter ingenting;
   - en feil i Storage-listingen eller -slettingen stopper før `deleteUser`;
   - en feil i `deleteUser` gir `MESSAGE_GENERIC`;
   - en feil i `signOut` gir likevel `ok`;
   - ugyldig inndata stopper før noe kjøres;
   - ingen e-post i loggen.
2. **`tests/security/admin-imports.test.ts`:** tillat nøyaktig `features/account/delete-account-action.ts` (Beslutning 4).
3. **Dialogen og headeren** (5.2, 5.3), med DOM-tester:
   - e-posten lastes og vises;
   - knappen er `aria-disabled` til teksten stemmer, også med andre store eller små bokstaver og mellomrom;
   - et mislykket oppslag av e-posten håndteres;
   - feilmeldingen vises inline og dialogen forblir åpen;
   - suksess gir toast og navigering;
   - dobbel sending hindres;
   - «Du må logge inn på nytt.» fører til navigering.
4. **Isolasjonstest mot dev** (`tests/isolation/account-delete.test.ts`):
   - Én admin-opprettet bruker, med `auth.admin.createUser` og `email_confirm: true` pluss `signInWithPassword` på brukersesjonsklienten, så registreringsgrensen ikke belastes.
   - Testdata lagt inn med admin-klienten: minst én rad i hver av de 15 tabellene, pluss to Storage-objekter under `{userId}/`, ett med `documents`-rad og ett foreldreløst.
   - Den ekte `deleteAccount` kjøres, med `createClient` mocket til brukerens sesjon.
   - Sjekk at alle 15 tabellene har 0 rader for `user_id` (admin), at prefikset er tomt i Storage, at `auth.admin.getUserById` gir 404, og at `signInWithPassword` med e-post og passord feiler.
   - Sjekk også at sesjonen faktisk ble fjernet: en `createServerClient` med en registrerende cookie-adapter, der `setAll` tømmer sesjonscookiene. Det verifiserer antakelsen i 5.1, steg 6.
   - I tillegg en bruker B som ikke er berørt: B kaller `deleteAccount` med A sin e-post og får avvisning, og A sine data står igjen.
5. **Playwright:** ny `tests/e2e/account-delete.spec.ts`. En egen admin-opprettet bruker, med samme mønster som `mobile-seed`, logger inn, åpner «Slett kontoen» i headeren og skriver feil e-post (feilmelding), deretter riktig e-post. Testen sjekker toasten og `/auth/login`, at innlogging feiler, og at brukeren er borte (admin). Oppdater listen over spec-filer i `tests/security/weak-points-structure.test.ts`. I `mobile-layout.spec.ts` legges dialogen inn blant dialogene som sjekkes ved 360 px.
6. **`deferred-work.md`:** før inn restrisikoen ved delvis feil (Beslutning 3) og U3 hvis den godtas.
7. **Full verifisering:** tsc, lint, `npm test`, E2E i alle tre motorer, og en nettlesersjekk mot dev.
8. Tre-reviewer-runde, patch-runde, secrets-scan, commit og lukking. Ingen prod-migrasjon.

## 7. Standardvalg

- **Tekster:**
  - knapp: «Slett kontoen»;
  - dialogtittel: «Slette kontoen din?»;
  - beskrivelse: se 5.2;
  - etikett: «Skriv inn {e-post} for å bekrefte»;
  - mens e-posten lastes: «Henter e-postadressen …»;
  - bekreftelsesknapp: «Slett kontoen», og «Sletter …» mens den pågår;
  - avbryt: «Avbryt»;
  - toast: «Kontoen din og alt innholdet er slettet.»;
  - feil e-post: «E-postadressen stemmer ikke med kontoen din.»;
  - generisk feil: «Noe gikk galt. Prøv igjen.»;
  - ingen sesjon: «Du må logge inn på nytt.»
- **E-postsjekken:** begge strengene trimmes og gjøres om til små bokstaver før sammenligning.

## 8. Grenser og kjente begrensninger

- Ingen angrefrist, ingen myk sletting og ingen bekreftelse via e-post (kreves ikke av FR4 eller AC).
- Restrisikoen ved delvis feil (Beslutning 3) er godtatt og føres i `deferred-work.md`.
- Jobber som kjører under slettingen stopper stille (Beslutning 6).
- **Andre enheter og faner (U3, godtatt):** en annen enhet eller fane med en eldre sesjon kan se tomme eller utdaterte sider i inntil `jwt_expiry` (1 time) etter slettingen. Den kan verken hente data eller skrive noe. Dette føres i `deferred-work.md`, samme mønster som de andre tidsvindu-begrensningene (Story 5.1 H4, Story 5.3 `finished_at`).

## 9. Spec Change Log

- 2026-12-02: v1 skrevet av orkestratoren etter kartleggingen og beslutningene 1–6. Selvgjennomgangen fant fire nye punkter (U1–U4), som legges fram før frys.
- 2026-12-02: U1–U4 avklart og innarbeidet. U1 ble Beslutning 7 (e-posten vises). U2, U3 og U4 er presiseringer, ikke produktavveininger. v1 godkjent og frosset (menneskelig godkjenning). Del 1–4 ligger i `<frozen-after-approval>`-blokken; `status: frozen`, `baseline_commit: '093a388'`. Sjekksum for blokken (ankret `awk` fra linjen som starter med `<frozen-after-approval` til linjen som starter med `</frozen-after-approval>`, `tr -d '' | sha256sum`): `b121fe1749c956359b11ce5932b1cf315129bee6d7c0e76f3d5d91665e277977`.

## Implementasjonsnotater

### Avklaringer før frys (U1–U4, 2026-12-02)

- **U1:** Beslutning 7. Dialogen viser e-posten og aktiverer knappen først ved treff.
- **U2, mekanismen for Beslutning 2 (godkjent):** action-en tømmer cookien (5.1, steg 6) og returnerer `{ ok: true }`. Klienten viser toasten og kaller `router.replace("/auth/login")`. En Server Action som kaller `redirect()`, kunne ikke samtidig latt klienten vise toasten.
- **U3, andre enheter og faner (godtatt som kjent begrensning):** access-tokens er gyldige i inntil `jwt_expiry = 3600` sekunder, og proxyen verifiserer JWT-en lokalt (`getClaims`). En annen enhet kan derfor se tomme sider i inntil én time, men ingen data, fordi radene er borte og RLS bruker `auth.uid()`. Skriving feiler på fremmednøkkelen, og refresh-tokenet er ugyldig. Føres i `deferred-work.md` (oppgave 6).
- **U4, plass i headeren ved 360 px (avgjort, med rekkefølge for reserveløsning):**
  - Prøv først tekstknappen «Slett kontoen» med `size="sm"`.
  - Får den ikke plass ved 360 px, brukes en ikonknapp med `aria-label="Slett kontoen"` og synlig tekst fra `sm:`.
  - Ikke en kontomeny, fordi den skulle endret plasseringen av «Logg ut».
  - Hvilket alternativ som ble brukt, føres i Implementasjonsnotater.

### Andre merknader

- **Beslutning 6:** ingen kodeendring. Oppførselen er dekket av AD-6 (en jobb uten rad stopper stille) og av `ai_call_log_failed` og `P0002` i Q&A.
- **Gjenbruk:** test- og E2E-hjelperne gjør allerede «Storage først, så bruker» (`deleteUserAndFiles` i `core-loop.spec.ts`, `deleteMobileUser` i `mobile-seed.ts`). Appkoden får sin egen implementasjon i `features/account`, fordi testhjelpere ikke skal importeres i appen.

### Implementasjon (2026-12-02, oppgave 1–7)

- **Filer:**
  - `features/account/delete-account-action.ts`: Server Action, den eneste filen i `features/account` som importerer admin-klienten.
  - `features/account/delete-storage.ts`: `listObjectPaths` og `removeUserObjects`. Klienten sendes inn som parameter, sidene leses med 100 per side, og det slettes i batcher på 100. Mapper følges til dybde 5, og etterpå sjekkes det at prefikset er tomt.
  - `features/account/delete-messages.ts`: tekster og `normaliseEmail`/`emailMatches`.
  - `features/account/components/delete-account-dialog.tsx`: dialogen.
  - `components/app-header.tsx`: monterer dialogen og er fortsatt en serverkomponent.
- **Navigering og `sessionGone` (U2):** når sesjonen allerede er borte, returnerer action-en `sessionGone: true` i tillegg, så klienten vet at den skal navigere til `/auth/login` (5.2).
- **5.1, steg 6 er verifisert:** `signOut({ scope: "local" })` tømmer sesjonscookiene også etter at brukeren er slettet. Isolasjonstesten bruker en ekte `@supabase/ssr`-serverklient over en cookie-jar i minnet, og etter `deleteAccount` er alle `auth-token`-cookiene borte. Ingen eksplisitt cookie-sletting trengs.
- **U4, utfallet:** tekstknappen «Slett kontoen» med `size="sm"` (`variant="ghost"`) får plass ved 360 px. `mobile-layout` er grønn på alle 16 rutene i tre motorer, og ikonknappen trengs ikke.
  - Visuell merknad fra nettlesersjekken: ved 360 px brekker logo-lenken «AI Study Buddy» nå over to linjer. Headeren er fortsatt 65 px høy, og det er ingen overflyt.
  - Bekreftelsesknappen er `aria-disabled` og ser ikke dempet ut, samme mønster som slettedialogen for kurs.
- **Tester:**
  - `tests/unit/account-delete-action.test.ts` (16): rekkefølge, e-post som ikke stemmer, Storage-feil som stopper før `deleteUser`, nytt forsøk, `signOut`-feil, ugyldig inndata, ingen e-post i loggen, sideinndeling og batcher.
  - `tests/unit/delete-account-dialog.test.tsx` (5).
  - `tests/isolation/account-delete.test.ts` (3) mot dev: alle 15 tabellene fylt, deretter 0; foreldreløs fil fjernet; 404 fra `getUserById`; innlogging feiler; cookie tømt; B med A sin e-post avvist.
  - `tests/e2e/account-delete.spec.ts` i tre motorer.
  - `mobile-layout` sjekker dialogen ved 360 px.
  - `admin-imports.test.ts` tillater nøyaktig `delete-account-action.ts`.
  - Listen over spec-filer er utvidet.
- **`deferred-work.md`:** delvis feil (Beslutning 3) og andre enheter (U3) er ført inn.
- **Verifisering etter oppgave 1–7:** `tsc` og lint rene; `npm test` 110 filer og 2057 tester grønne; E2E (chromium, firefox, webkit) 14 grønne og 2 hoppet over med vilje; 0 testbrukere igjen på dev.

## Review Triage Log

### Pass 1 (2026-12-02): Blind Hunter (B#), Edge Case Hunter (E#), Verification Gap (V#)

Diff: hele story-endringen (`scratchpad/story71-review.diff`, 1165 linjer). Navngitte risikoer:
- (A) Andres data eller sletting uten riktig e-post: alle tre sier **holder**.
- (B) Delvis feil, rekkefølge og trygg retry: **holder**, med forbehold (T3, T4, T5).
- (C) Cookie, toast og navigasjon: **holder på happy path**, men er brutt på kantstiene (T1, T2).
- (D) Header og dialog på 360 px, a11y og cacheComponents: **holder**, med små a11y-merknader (T7).

| # | Funn (kilder) | Alvor | Rute |
|---|---|---|---|
| T1 | Sesjonen utløper mens dialogen er åpen. Proxyen svarer 401 `session_expired`, og catch-blokken viser «Noe gikk galt», så studenten blir sittende fast. Husmønsteret `isActionSessionExpired` brukes ikke. (B1, V1, E1) | Middels | patch |
| T2 | `sessionGone`-grenen sletter ikke cookien. Meldingen settes inline og forsvinner med én gang ved navigasjon, og studenten får aldri vite at kontoen er slettet (tapt svar → retry → `user_not_found`). Ikke-nettverksfeil fra `getUser` (429/400) tolkes også som «sesjon borte». (B2, E2, E4) | Lav–middels | patch, **H1** |
| T3 | To faner, eller et tapt svar: `deleteUser` gir 404 i det andre kallet og viser en generisk feil i stedet for idempotent suksess. (E3) | Lav | patch, **H2** |
| T4 | En opplasting som kjører mellom verifisering og `deleteUser` etterlater en foreldreløs fil. (B3, V7, E7) | Lav | defer: legges til under Beslutning 3 i deferred-work |
| T5 | Storage-sletting er sekvensiell og ubegrenset: ca. 2N+2 kall. Fra 5000 oppføringer i én mappe går den ikke gjennom. (B4, E6) | Lav | defer: legges til under Beslutning 3 i deferred-work |
| T6 | `type="email"`: Chrome gjør om IDN-domener til punycode, så de aldri matcher. NFC og NFD sammenlignes også som ulike. (E5) | Lav | patch, **H3** |
| T7 | Dialog-UX og a11y: ingen visuell disabled-tilstand, ikke destructive-variant, fokus flyttes ikke til feltet, ingen «prøv igjen» når e-postoppslaget feiler, ingen aria-live på lastelinjen. (B6, E8) | Lav | **H4** |
| T8 | Testhull: E2E sjekker ikke `error` på Storage-list (B5); ingen nettleser-assert på at cookien er borte (V2); feilmeldingsteksten ved feil e-post er ikke testet (V3); retryable-grenen i `getUser` er ikke testet (V4); «login feiler» godtar hvilken som helst feil (V5); listen med 15 tabeller er hardkodet (V6); småstier (V8). | Lav | patch (tester) |

Forslag til de menneskelige beslutningene:
- **H1 (T2):** I action-ens `sessionGone`-gren kalles `signOut({scope:"local"})`. Klienten viser `toast(result.error)` før navigasjon. Bare `AuthSessionMissingError` og 401/403/404 regnes som «borte»; alt annet gir `MESSAGE_GENERIC`. Anbefaling: patch.
- **H2 (T3):** 404 fra `deleteUser` behandles som gjort, og flyten går videre til `signOut` og `{ok:true}`. Anbefaling: patch (én linje og én test).
- **H3 (T6):** `type="text"` med `inputMode="email"`, `autoCapitalize="none"`, `spellCheck={false}`, og `.normalize("NFC")` i `normaliseEmail`. Anbefaling: patch.
- **H4 (T7):** Patch: fokus til feltet når e-posten er klar, `aria-live="polite"` på lastelinjen, og en «Prøv igjen»-knapp når oppslaget feiler. Visuell disabled og destructive-variant: avvis som tilsiktet (samme mønster som kurssletting; U4 sier at knappen ikke dimmes visuelt). Alternativet er å patche alt.

**Menneskelige beslutninger (2026-12-02):**
- **H1:** patch, som foreslått.
- **H2:** patch.
- **H3:** patch, NFC på begge sider.
- **H4:** alternativ a. Bare den funksjonelle halvdelen: fokus, `aria-live` og «Prøv igjen». Ingen visuell demping og ingen rød knapp, i samme mønster som `delete-course-dialog.tsx` og U4.
- **T4 og T5:** defer.
- **T8:** patch alle.

### Patch-runden (2026-12-02)

- **T1:** Catch-blokken i dialogen sjekker `isActionSessionExpired(e)`. Proxyens 401 `session_expired` følger nå samme sluttbane som `sessionGone`.
- **T2/H1:** Action-en regner bare manglende bruker, `AuthSessionMissingError` og 401/403/404 som «sesjonen er borte», og kaller da `signOut({scope:"local"})`. En feil der blir bare logget. Alle andre feil fra `getUser` (429, 400, nettverk og 5xx) gir `MESSAGE_GENERIC`, og ingenting blir slettet. Ved «sesjonen er borte» lukker dialogen seg, viser toasten «Du må logge inn på nytt.» og går så til `/auth/login`. Meldingen står altså ikke lenger inline.
  - Dette er et godkjent avvik (H1) fra den frosne 5.2, som sier at meldingen vises inline.
  - Ved 401 fra proxyen kjørte action-en aldri, så ingen server-`signOut` skjer. Proxyen har da allerede funnet at sesjonen ikke er gyldig.
- **T3/H2:** En 404 fra `deleteUser` logges som `account_already_deleted`. Flyten fortsetter til `signOut` og `{ok:true}`, som er samme sluttbane som en vellykket sletting.
- **T6/H3:** Feltet er `type="text"` med `inputMode="email"`, `autoCapitalize="none"`, `autoCorrect="off"` og `spellCheck={false}`. `normaliseEmail` gjør trim, `normalize("NFC")` og lower-case, og brukes både i klienten og på serveren.
- **T7/H4:**
  - Fokus flyttes til feltet når e-posten er klar.
  - Lastelinjen har `role="status"` og `aria-live="polite"`.
  - Et mislykket oppslag viser feilen og knappen «Prøv igjen», som henter e-posten på nytt. Den nye UI-teksten er `DELETE_ACCOUNT_RETRY` i `delete-messages.ts`.
  - Bekreftknappen er uendret.
- **T4 og T5:** To nye oppføringer i `deferred-work.md`, ved siden av oppføringene for Beslutning 3 og U3.
- **T8:** Nye eller strammere tester.
  - Enhet, action:
    - 401/403/404 gir «sesjonen er borte» med `signOut`.
    - 429/400/nettverk/5xx gir generisk feil uten `signOut`.
    - `signOut`-feil når sesjonen er borte.
    - 404 fra `deleteUser`.
    - Teksten for feil e-post.
    - NFC.
    - Grensen på 320 tegn.
    - `MAX_DEPTH` og `MAX_LIST_PAGES`: 5000 feiler, 4999 går gjennom.
    - Loggtesten spionerer nå på alle `console`-nivåer.
  - Enhet, dialog:
    - «Sesjonen er borte», både fra flagget og fra proxyens 401.
    - En annen avvisning gir generisk feil.
    - Serverens svar om feil e-post vises inline med `aria-invalid` og `aria-describedby`.
    - Feltattributter og fokus.
    - Æøå i NFD.
    - Live-region.
    - «Prøv igjen» etter at oppslaget kaster.
    - Et gammelt oppslag forkastes, og lukk og åpne på nytt laster på nytt.
    - Escape og Avbryt er blokkert mens slettingen kjører.
  - Isolasjon:
    - `TABLES` sammenlignes med alle `create table public.*` i migrasjonene (V6).
    - Innlogging etter sletting må gi `invalid_credentials` (V5).
  - E2E:
    - Det finnes en `auth-token`-cookie før slettingen, og ingen etter (V2).
    - Storage-listen sjekker `error === null` (B5).
  - V3: E2E kan ikke nå serverens svar om feil e-post, fordi knappen er deaktivert i klienten. Teksten dekkes av enhetstesten og isolasjonstesten.

### Pass 2 (2026-12-02): egen konsistenssjekk av patch-runden

- **(A) holder fortsatt.**
  - `userId` kommer bare fra `getUser()`.
  - E-postsjekken (nå med NFC) kjører før admin-klienten lages.
  - Grenen for «sesjonen er borte» og grenen for andre feil returnerer begge før `createAdminClient`. Det er dekket av enhetstester.
- **(B) holder.**
  - Rekkefølgen er Storage, verifisering, `deleteUser`, `signOut`.
  - 404 fra `deleteUser` gjør steg 5 idempotent.
  - T4 og T5 er utsatt.
- **(C) holder nå også på kantstiene.**
  - Alle tre veiene der sesjonen er borte (manglende sesjon, 401/403/404 og proxyens 401) ender i lukket dialog, toast og `/auth/login`.
  - Når action-en kjører, slettes cookien.
  - Andre feil gir den generiske feilmeldingen, og brukeren kan prøve igjen.
- **(D) holder.**
  - `AppHeader` er uendret.
  - E2E for mobillayout (dialogen på 360 px) er grønn i alle tre motorer.
  - Knappen er uendret etter H4.
- **Ingen nye funn.**
  - Toasten for «sesjonen er borte» bruker `MESSAGE_SESSION_GONE` uansett kilde, så teksten er identisk.
  - Fokus-effekten kjører bare når dialogen er åpen og e-posten klar.
  - «Prøv igjen» øker oppslagstelleren, så et gammelt oppslag kan ikke overskrive det nye.
- **Den frosne blokken er urørt.** Sjekksummen er fortsatt `b121fe17…7277`.

**Verifisering etter patch-runden:**
- `tsc` og lint er rene.
- `npm test`: 110 filer og 2081 tester er grønne (+24).
- E2E (chromium, firefox og webkit): 14 er grønne og 2 er hoppet over med vilje.
- Ingen testbrukere er igjen på dev.

## Verifisering

- **Automatiske tester og bygg** (etter patch-runden, 2026-12-02):
  - `tsc` og `npm run lint` rene; `npm test` 110 filer og 2081 tester grønne;
  - E2E i chromium, firefox og webkit: 14 grønne og 2 hoppet over med vilje (desktop-passet kjører bare i chromium). Slette-flyten dekker feil e-post (knappen sperret), riktig e-post med store bokstaver og mellomrom, toasten, `/auth/login`, at session-cookien er borte, at brukeren, radene og Storage-prefikset er borte, og at samme e-post ikke kan logge inn igjen. Dialogen er målt på 360 px;
  - isolasjonstesten mot dev er grønn: alle 15 tabeller (sjekket mot migrasjonene) og Storage er tomme for A, B kan ikke slette A med A's e-post, `getUserById` gir 404, og innlogging gir `invalid_credentials`;
  - sjekksummen for den frosne blokken er uendret (`b121fe17…`), og det er 0 testbrukere igjen på dev.
- **Secrets-scan** før commit `3b9a583` var ren.
- **Utrulling:**
  - ingen migrasjon (kaskaden og Storage-policyene fantes fra før);
  - merge `aa00147` til `main`, Vercel success 2026-12-02 16:48 UTC.
- **Prod, menneskelig verifisering (2026-12-02),** gjort av studenten selv på aistudybuddy-plum.vercel.app med en frittstående testkonto:
  - «Slett kontoen» i headeren åpnet dialogen; først vistes lasteindikatoren, deretter riktig e-postadresse og bekreftelsestekst (Beslutning 7);
  - feil tekst i feltet og et trykk på «Slett kontoen» gjorde ingenting. Knappen er bevisst ikke visuelt nedtonet, bare `aria-disabled` og sperret i `confirm()` (U4, H4);
  - riktig e-postadresse og «Slett kontoen» slettet kontoen, toasten «Kontoen din og alt innholdet er slettet.» ble vist, og brukeren ble sendt til `/auth/login` (Beslutning 2).
- **Ingen avvik observert i prod.** Kjente, godtatte begrensninger står i `deferred-work.md`: delvis feil (Beslutning 3), andre enheter inntil `jwt_expiry` (U3), opplasting midt i slettingen (T4) og Storage-grensene (T5).
