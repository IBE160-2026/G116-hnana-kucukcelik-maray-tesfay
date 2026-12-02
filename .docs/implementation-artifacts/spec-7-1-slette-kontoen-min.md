---
spec: spec-7-1-slette-kontoen-min
stories: ["7.1 Slette kontoen min"]
epic: 7
status: frozen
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

## Review Triage Log

(tom til review)

## Verifisering

(tom til verifisering)
