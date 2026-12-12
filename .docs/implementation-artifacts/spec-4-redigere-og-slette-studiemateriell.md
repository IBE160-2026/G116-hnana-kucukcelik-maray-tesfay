---
spec: spec-4-redigere-og-slette-studiemateriell
stories: ["4.1 Redigere studiemateriell", "4.2 Slette enkeltelementer"]
epic: 4
status: 'done'
version: v2.1
baseline_commit: '4ea1823'
frs: [FR28, FR29]
ads: [AD-3, AD-9, AD-10, AD-11]
ux: [UX-DR3, UX-DR16]
---

# Spec 4 — Redigere og slette studiemateriell (Story 4.1 + 4.2)

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## 0. Omfang og beslutninger

Story 4.1 og 4.2 skrives og implementeres som **én kombinert spec** (brukervalg), siden begge rører de samme fire materialtabellene, den samme nye spørsmål-listesiden, og den samme Rediger-/Slett-raden på hvert element.

**Beslutninger tatt interaktivt med brukeren før v1 ble skrevet:**

1. **Edit-mekanisme: navngitte, smale `security definer`-RPC-er**, bundet til `auth.uid()` — samme mønster som `answer_question`/`weak_point_detail`/`retry_generation_job`. Fire skriver (`edit_summary_point`, `edit_key_concept`, `edit_flashcard`, `edit_question`) pluss én lese-RPC bare for spørsmål (`question_edit_detail`, se beslutning 5) — fem RPC-er totalt, ikke fire (rettet fra v1, feil F2).
2. **Spørsmål får en ny, egen listeside** `/documents/[documentId]/sporsmal`, i samme mønster som Sammendrag/Nøkkelbegreper/Flashcards.
3. **Én kombinert spec/implementasjon** for 4.1+4.2.

**Beslutninger tatt av orkestratoren i v1 (uendret, bekreftet riktige av dev-agentens gjennomgang):**

4. **Slett-mekanisme: tabellrettighet, ikke RPC.** `grant delete on <tabell> to authenticated`; RLS (`<tabell>_owner_all`, `cmd = ALL`) håndhever eierskap. Ingen ny RPC.
5. **`question_edit_detail` er et eksplisitt, navngitt unntak fra AD-9.** AD-9 sier ordrett: «Correct options and model answers are sent to the client only after the answer is submitted.» (rettet, feil F4 — v1 nevnte bare unntaket i spec-prosa, ikke at AD-9 selv må oppdateres). **Ny implementasjonsoppgave:** `ARCHITECTURE-SPINE.md` sin AD-9 får en ny linje under Rule som navngir dette unntaket, akkurat slik Story 3.3 la et unntak inn i AD-3. Unntaket er fortsatt bare dette ene, smale lesestedet, kalt bare når studenten selv trykker «Rediger».
6. **`source_pages` og `verification_status`/`unverified_reason` røres aldri av noen edit-RPC. `edited_by_user` settes alltid til `true` ved vellykket lagring** (rettet, feil F1 — v1 sa feilaktig at `edited_by_user` «aldri røres»; det den aldri gjør er røre de tre andre feltene). `badgeStateFor` (riktig plassering: `features/material/badge-state.ts`, ikke `verification-badge.tsx` — rettet, feil F3) trenger ingen endring.
7. **Et spørsmåls `type` kan ikke endres ved redigering.**
8. **Sletting er permanent**, ingen angre-mulighet.

**Nye beslutninger, tatt interaktivt etter dev-agentens korrekthetsgjennomgang av v1:**

9. **(Svarer på v1 sitt punkt A / feil F5) Spørsmål-listen viser bare spørsmålstekst og merke — ingen kildehenvisning, ingen «ikke verifisert»-begrunnelse.** `listQuestions` følger nøyaktig samme restriksjon som `listQuizQuestions` (Story 3.2 Beslutning 5): henter **ikke** `source_pages`/`unverified_reason`, sender `unverified_reason: null` til `verificationOf`. Kildehenvisning og begrunnelse vises først inni Rediger-dialogen (som uansett viser fasiten via `question_edit_detail`). `editedByUser` («Redigert av deg») vises som normalt — det røper ingen fasit.
10. **(Svarer på v1 sitt punkt B) `replace_material` kan i dag kjøre på nytt mot et dokument som allerede har redigerte elementer, og vil stille slette dem — dette er et eksisterende hull (ikke noe Epic 4 skaper), og godtas som en kjent, dokumentert begrensning fram til Story 5.1**, som uansett skal bygge ekte regenerering og AD-11s planlagte bekreftelsesflagg. Logges i `deferred-work.md`, eksplisitt koblet til AD-11.
11. **(Svarer på v1 sitt punkt D) Redigering av et nøkkelbegrep eller spørsmål avvises som duplikat med nøyaktig samme regel generering allerede bruker** (`normaliseTerm`: trim, mellomrom slått sammen, små bokstaver), sjekket mot **alle andre nøkkelbegreper, eller alle andre spørsmål uansett `questions.type`, i samme dokument** (egen rad unntatt — presisert v2.1, K4: «samme type» i v2 kunne mistolkes som «bare mot spørsmål av samme flervalg/kortsvar-type», mens generering faktisk sjekker spørsmålstekst på tvers av begge typer). Sammendragspunkter og flashcards har ingen tilsvarende regel i generering, og får derfor ingen ny dupliseringssjekk ved redigering heller.
12. **(Svarer på v1 sitt punkt C/F — ny) Redigering av et spørsmål blokkeres når spørsmålet har minst én lagret rad i `question_answers`** (uansett verdikt) — et bevisst, navngitt avvik fra FR28s ubetingede ordlyd, bare for akkurat denne typen og bare for selve redigeringen. En rad i `question_skips` blokkerer **ikke** redigering (et hoppet-over spørsmål bærer ingen fasit-avhengig tilstand andre steder). **Sletting er upåvirket** — et besvart spørsmål kan fortsatt slettes (FR29 uendret, AD-10-kaskaden rydder opp i `question_answers` som før). `edit_question` sjekker dette rett etter eierskapssjekken, før feltvalidering, og gir SQLSTATE `55000` («allerede besvart») hvis blokkert — samme konvensjon som `answer_question` sin «attempt is finished». `question_edit_detail` (lesingen) er **upåvirket** og fungerer uansett svar-status, siden det ikke avslører noe quiz-tilbakemeldingen ikke allerede ville ha avslørt for akkurat det spørsmålet etter et svar.
13. **(Svarer på v1 sitt punkt E) Sletting av det siste ubesvarte spørsmålet i et pågående, ikke avsluttet quiz-forsøk et annet sted godtas som en kjent, dokumentert begrensning** — forsøket kan da aldri avsluttes og viser permanent den eksisterende «last siden på nytt»-meldingen (`quiz-session.tsx`, `MESSAGE_QUIZ_GONE`). Logges i `deferred-work.md`. Ingen kryss-tabell-sjekk legges til i slette-handlingen.

## 1. Datamodell / migrasjon

Én ny migrasjon. Ingen endring i eksisterende kolonner, ingen nye kolonner, ingen nye tabeller.

```sql
-- Delete: RLS (owner_all, cmd=ALL) håndhever allerede eierskap; bare grant mangler.
grant delete on public.summary_points to authenticated;
grant delete on public.key_concepts  to authenticated;
grant delete on public.flashcards    to authenticated;
grant delete on public.questions     to authenticated;

-- Edit: fem nye RPC-er, alle security definer, bundet til auth.uid().
-- revoke all from public, anon, authenticated FØR grant execute to authenticated,
-- for hver av de fem.
```

**Eksakte lengdegrenser** (bekreftet mot CHECK-betingelser og `lib/ai/schemas.ts`, feil F7 — v1 nevnte bare «ikke-tom etter trim», som ville truffet databasens `23514` i stedet for et kontrollert `22023`):

| Felt | Min | Maks |
|---|---|---|
| `summary_points.text` | 1 | 4000 |
| `key_concepts.term` | 1 | 200 |
| `key_concepts.definition` | 1 | 1000 |
| `flashcards.front` | 1 | 500 |
| `flashcards.back` | 1 | 2000 |
| `questions.question` | 1 | 1000 |
| `questions.explanation` | 1 | 2000 |
| `questions.model_answer` | 1 | 2000 |
| hvert alternativ i `questions.options` | 1 | 500 (ingen DB-grense; 500 er generatorens `OPTION_MAX`, håndheves her for konsistens) |

Alle verdier trimmes før de sjekkes og lagres (samme som generering).

**Felles SQL-hjelpere (nye, v2.1, K3).** Postgres sin innebygde `trim()` fjerner bare mellomrom (`' '`), ikke linjeskift/tab/andre Unicode-mellomrom — bekreftet empirisk mot dev: `length(trim(E'\n\t x \n'))` gir `6`, ikke `1`. JavaScripts `.trim()`/`normaliseTerm` fjerner alle disse. Migrasjonen definerer derfor private SQL-funksjoner (tre etter presisjonsrettelsen) som alle fem RPC-er bruker, i stedet for Postgres sin egen `trim()`/`lower()`:
- Tegnklassen er eksplisitt og lik JavaScripts `\s` (ECMAScript WhiteSpace + LineTerminator), ikke Postgres sin `\s` (ICU `u_isspace`, som mangler U+FEFF og i tillegg treffer U+0085 og U+001C–001F): `[\t\n\v\f\r    -     　﻿]`, her kalt `WS` (presisert etter review B2/E5/V2, se Change Log).
- `public._material_trim(t text) returns text`: `regexp_replace(t, '^WS+|WS+$', '', 'g')` — fjerner ledende/avsluttende whitespace nøyaktig som JavaScripts `.trim()`.
- `public._material_collapse(t text) returns text`: `regexp_replace(_material_trim(t), 'WS+', ' ', 'g')` — trimmet og indre whitespace slått sammen, slik generering lagrer et begrep (tredje hjelper, lagt til ved presisjonsrettelsen, review V8).
- `public._material_normalise(t text) returns text`: `lower(_material_collapse(t))` — speiler `normaliseTerm` i `lib/ai/key-concepts.ts` nøyaktig (trim, kollaps indre whitespace, lower). Database-lokalen er `en_US.UTF-8` med ICU-provider, bekreftet å gi riktige norske bokstaver (`lower('ØÆÅ ÉÜ')` → `øæå éü`).
Alle er `security invoker`, ikke eksponert for noen rolle (bare brukt internt av de fem edit-RPC-ene).

## 2. RPC-design

Alle fem funksjoner: `security definer`, `set search_path = ''`, `revoke all on function ... from public, anon, authenticated;` etterfulgt av `grant execute on function ... to authenticated;`. Alle krever `auth.uid() is not null` (ellers `28000`). Alle sjekker eierskap **før** noen feltvalidering, og returnerer `P0002` med identisk melding `"<funksjonsnavn>: not found"` enten raden ikke finnes eller tilhører en annen bruker. Alle returnerer `jsonb` med camelCase-nøkler. Alle bruker `_material_trim`/`_material_normalise` (ikke `trim()`/`lower()` direkte) for trimming og dupliseringssjekker.

**`edit_summary_point(p_id uuid, p_text text) returns jsonb`**
- `p_text` trimmet, lengde 1–4000 (ellers `22023`).
- `update ... set text = _material_trim(p_text), edited_by_user = true where id = p_id and user_id = auth.uid() returning id, text, edited_by_user`.
- Retur: `{ id, text, editedByUser }`.

**`edit_key_concept(p_id uuid, p_term text, p_definition text) returns jsonb`**
- `p_term` trimmet og med indre whitespace slått sammen til ett mellomrom, som generering (`lib/ai/key-concepts.ts`; presisert etter review V8), 1–200; `p_definition` trimmet 1–1000 (ellers `22023`).
- **Duplikatsjekk (beslutning 11):** `_material_normalise(p_term)` må ikke matche `_material_normalise(term)` for noen annen rad i samme `document_id` (ellers `23505`, egen kode — se feilkonvensjonen under, K2).
- Retur: `{ id, term, definition, editedByUser }`.

**`edit_flashcard(p_id uuid, p_front text, p_back text) returns jsonb`**
- `p_front` trimmet 1–500, `p_back` trimmet 1–2000 (ellers `22023`). Ingen duplikatsjekk (generering har ingen tilsvarende regel for flashcards).
- Retur: `{ id, front, back, editedByUser }`.

**`question_edit_detail(p_id uuid) returns jsonb`** — read-only, AD-9-unntak (beslutning 5), **upåvirket av svar-status** (beslutning 12).
- Retur: `{ id, type, question, options, correctOption, explanation, modelAnswer, editedByUser, hasAnswers }`. `hasAnswers` er `exists(select 1 from question_answers where question_id = p_id)` — nytt felt, slik at UI (om den likevel kalles) kan vise en forklarende, låst tilstand i stedet for å feile stille.

**`edit_question(p_id uuid, p_question text, p_options text[], p_correct_option int, p_explanation text, p_model_answer text) returns jsonb`**
- Leser eksisterende rads `type` og eierskap først (`P0002` hvis ikke funnet/ikke din).
- **Blokkert hvis besvart (beslutning 12):** `if exists(select 1 from question_answers where question_id = p_id) then raise exception 'edit_question: already answered' using errcode = '55000'; end if`.
- `p_question` trimmet 1–1000, og `_material_normalise(p_question)` må ikke matche noen annen rad i samme `document_id`, uansett den andre radens `type` (ellers `23505`, duplikatsjekk, beslutning 11/K4).
- Hvis `type = 'multiple_choice'`: `p_options` må ha **nøyaktig 4** elementer, hvert trimmet, ikke-tomt, maks 500 tegn, parvis ulike etter `_material_normalise`; `p_correct_option` i `[0, 3]`; `p_explanation` trimmet 1–2000; `p_model_answer` må være `null`. Ellers `22023`.
- Hvis `type = 'short_answer'`: `p_model_answer` trimmet 1–2000; `p_options`/`p_correct_option`/`p_explanation` må alle være `null`. Ellers `22023`.
- Oppdaterer bare feltene som hører til typen, pluss `edited_by_user = true`. Rører aldri `type`, `source_pages`, `verification_status`, `unverified_reason`.
- Retur: `{ id, type, question, options, correctOption, explanation, modelAnswer, editedByUser }`.

**Feilkonvensjon, samlet:**

| SQLSTATE | Betydning | Gjelder |
|---|---|---|
| `28000` | ikke innlogget | alle fem |
| `P0002` | finnes ikke / ikke din (identisk melding) | alle fem |
| `22023` | ugyldig input: tom/for lang tekst, feil antall/ulike alternativer internt i ett spørsmål, `correct_option` utenfor rekkevidde | `edit_summary_point`, `edit_flashcard` (bare lengde), `edit_key_concept` (lengde), `edit_question` (lengde + antall/ulike alternativer + rekkevidde) — rettet, K1 (v2 glemte `edit_summary_point` i denne raden) |
| `23505` | duplikat: samme `_material_normalise`-verdi som en annen rad i dokumentet | `edit_key_concept`, `edit_question` — ny, egen kode (K2), slik at Server Action/UI kan skille duplikatfeilen fra andre `22023`-feil uten å tolke feilteksten |
| `55000` | spørsmålet er allerede besvart, kan ikke redigeres | `edit_question` |

## 3. Server Actions og komponenter

Alle edit-/delete-handlinger lever i det **eksisterende** `features/material`-modulen, slik epics.md selv sier.

- `features/material/edit-actions.ts`: `editSummaryPoint`, `editKeyConcept`, `editFlashcard`, `editQuestion`, `getQuestionEditDetail` — studentens egen sesjon, ikke admin-klienten. Zod validerer RPC-ens jsonb-retur.
- `features/material/delete-actions.ts`: `deleteSummaryPoint`, `deleteKeyConcept`, `deleteFlashcard`, `deleteQuestion` — hver `.from(table).delete().eq("id", id).select("id")` (`.select("id")` lagt til, rettet feil F6 — uten den vet PostgREST ikke å rapportere antall slettede rader; virker for alle fire tabellene siden `id` har kolonnerettighet også på `questions`). `0` rader i svaret (finnes ikke/ikke din) gir samme generiske feiltekst som RPC-enes `P0002`-konvensjon.
- `revalidatePath`: dokumentets egen materialside, dokumentets indeksside, og — bare for spørsmål — kursets side (svake punkter).
- `features/material/components/edit-item-dialog.tsx` (delt), `delete-item-button.tsx` (delt) — som i v1.
- `SummaryList`, `KeyConceptList`, `FlashcardList` får Rediger-/Slett-knapp som i v1.
- **`QuestionList` (ny, `features/generation/components/question-list.tsx`) viser bare spørsmålstekst, merke (uten begrunnelse) og «Redigert av deg» (beslutning 9).** Rediger-knappen er **disabled** med kort forklarende tekst («Besvart — kan ikke redigeres») for et spørsmål der `listQuestions` rapporterer minst ett svar (beslutning 12); Slett-knappen er alltid aktiv. `listQuestions` (ny spørring) henter `id, generation_job_id, position, type, question, verification_status, edited_by_user` (**ikke** `source_pages`/`unverified_reason`/`options`/`correct_option`/`explanation`/`model_answer`) pluss, i én egen spørring, hvilke `question_id`-er i dokumentet har minst én rad i `question_answers`, for å sette `hasAnswers` per rad.
- Ny rute `app/documents/[documentId]/sporsmal/page.tsx`, i `MaterialShell`, `title="Spørsmål"` — samme 15-linjers mønster som de tre andre (`MaterialShell` tar bare `{ params, title, render }`, ingen andre slots).
- `app/documents/[documentId]/page.tsx`: ny `<li>` «Åpne spørsmålene», betinget på `quizQuestionCount > 0`, plassert rett før `<StartQuizItem>`. `kinds`/`MATERIAL_TABLES`/`stepHref`/`STEP_ROUTES` røres ikke (bekreftet av dev-agenten: disse inneholder i dag bare de tre andre tabellene, og skal fortsette å gjøre det).

## 4. Frosne akseptansekriterier

**Gitt** et sammendragspunkt, nøkkelbegrep, flashcard eller ubesvart spørsmål
**Når** studenten trykker «Rediger»
**Så** åpnes en `Dialog` med feltene for akkurat den typen, pluss «Lagre» og «Avbryt» (FR28, UX-DR16)

**Gitt** et spørsmål som har minst ett lagret svar
**Når** studenten ser på spørsmål-listen
**Så** er Rediger-knappen deaktivert med forklaringsteksten «Besvart — kan ikke redigeres»; Slett-knappen er uendret aktiv (beslutning 12)

**Gitt** et spørsmål spesifikt, ennå ubesvart
**Når** Rediger-dialogen åpnes
**Så** hentes gjeldende verdier — inkludert riktig svar/forklaring/modellsvar — via `question_edit_detail`, ikke fra listens egen (fasit-frie) spørring (beslutning 5)

**Gitt** en ny tekst som er en duplikat (etter `_material_normalise`) av et annet nøkkelbegrep eller spørsmål i samme dokument
**Når** studenten trykker «Lagre»
**Så** avvises lagringen med en inline feilmelding, og teksten i dialogen beholdes (beslutning 11)

**Gitt** et redigert element
**Når** «Lagre» lykkes
**Så** setter riktig `edit_*`-RPC `edited_by_user = true` uten å røre `source_pages` eller `verification_status`, og kortet viser «Redigert av deg» i `text-xs` muted ved siden av merket (FR28)
**Og** hvis lagring feiler, vises servermeldingen inline i dialogen og teksten beholdes uendret

**Gitt** et element redigert mens det ennå er `pending`
**Når** jobben har avsluttet uten å ha grunnet det
**Så** viser merket «Ikke sjekket», med den dempede linjen «Redigert før sjekken ble ferdig.» (UX-DR3) — allerede dekket av eksisterende `badgeStateFor`-logikk i `features/material/badge-state.ts`

**Gitt** et hvilket som helst element, inkludert et besvart spørsmål
**Når** studenten velger «Slett» og bekrefter i en `AlertDialog`
**Så** slettes bare den raden, av en `features/material` Server Action (FR29)

**Gitt** et slettet spørsmål
**Når** studenten senere tar en quiz eller åpner svake punkter
**Så** vises ikke spørsmålet i noen av delene, siden svarene fjernes av `on delete cascade` og `weak_points`-viewet ikke lenger returnerer det (FR29, AD-10)

**Gitt** et slettet flashcard
**Når** en repetisjon starter
**Så** er kortet ikke med, og dets `flashcard_marks`-rad er borte (AD-10)

## 5. Standardvalg (UI-tekst)

- Knapper: «Rediger» (Pencil), «Slett» (Trash2), lucide-react.
- Deaktivert Rediger-knapp på et besvart spørsmål: «Besvart — kan ikke redigeres» (kort, som tooltip/hjelpetekst ved siden av den deaktiverte knappen).
- Dialog-titler: «Rediger sammendragspunkt» / «Rediger nøkkelbegrep» / «Rediger kort» / «Rediger spørsmål».
- Feltetiketter: sammendrag «Tekst»; nøkkelbegrep «Begrep» + «Forklaring»; flashcard «Forside» + «Bakside»; spørsmål (flervalg) «Spørsmål» + «Svaralternativer» (radio «Riktig svar») + «Forklaring»; spørsmål (kortsvar) «Spørsmål» + «Fasitsvar».
- Duplikatfeil inline (`23505`): «Dette finnes allerede i dokumentet.»
- Allerede besvart inline (`55000`, K5 — ny: dekker rasen der spørsmålet blir besvart i en annen fane mellom listevisningen og «Lagre»): «Spørsmålet er besvart og kan ikke lenger redigeres.»
- Generisk lagringsfeil inline (`28000`/`P0002`/øvrig `22023`): «Kunne ikke lagre. Prøv igjen.»
- Slett-bekreftelse: tittel «Slette dette elementet?», beskrivelse «Dette fjerner det permanent. Handlingen kan ikke angres.», knapper «Avbryt» / «Slett» (destructive).
- «Redigert av deg», `text-xs` muted.

</frozen-after-approval>

## 6. Grenser og kjente begrensninger (for `deferred-work.md`)

- **Regenerering kan slette redigeringer** (beslutning 10): `replace_material` sletter og setter inn alle rader for et dokument ved enhver ny generering, uansett `edited_by_user`. Eksisterer allerede i dag, blir reelt skadelig først nå. Koblet eksplisitt til AD-11s planlagte bekreftelsesflagg, løses i Story 5.1.
- **Åpen quizfane mens spørsmålet redigeres i en annen fane** (review B3, menneskelig produktvalg 2026-11-25): quizsiden viser spørsmål og alternativer slik de var ved innlasting; redigeres et ubesvart spørsmål i en annen fane (f.eks. ny rekkefølge på alternativene eller nytt riktig svar), rettes et senere svar i den åpne fanen mot den lagrede, nye fasiten — også om studenten valgte ut fra alternativene de så. Vinduet er hele den åpne quiz-økten, ikke millisekunder. Krever samme student i to faner/enheter; ingen risiko på tvers av brukere, bare studentens eget verdikt på det ene spørsmålet. Å blokkere redigering under et åpent forsøk ville endre beslutning 12.
- **Ingen klienttimeout i redigerings- og slettedialogene** (review E6, menneskelig produktvalg 2026-11-25): mens et kall pågår kan dialogen ikke lukkes (Esc, «Avbryt», klikk utenfor), og et kall som henger låser den til funksjonens maks varighet; neste Server Action køes bak (Next kjører dem én om gangen per klient). Samme aksepterte mønster som Story 3.4 E6 og omdøp-dialogen.
- **Siste ubesvarte spørsmål slettet i et åpent forsøk** (beslutning 13): forsøket kan aldri avsluttes, viser permanent «last siden på nytt». Samme mønster som flere tidligere aksepterte «endres andre steder»-tilfeller i prosjektet.
- **Svar og redigering av samme spørsmål samtidig** (menneskelig beslutning 2026-11-25, alternativ a; funnet empirisk i pre-implementasjonssjekken): beslutning 12 (et besvart spørsmål kan ikke redigeres) holder når svaret kommer først, men ikke når redigeringen allerede er i gang. For **flervalg** leser `answer_question` spørsmålet uten lås, regner verdiktet mot den gamle fasiten og lagrer svaret etter at redigeringen er committet; vinduet er millisekunder (varigheten av redigeringstransaksjonen i `edit_question`). For **kortsvar** er vinduet lengre — varigheten av AI-vurderingen mellom `short_answer_context` (leser modellsvaret) og `submit_short_answer` (lagrer verdiktet) — siden modellsvaret det vurderes mot kan bli redigert mens vurderingen pågår. Resultatet er et redigert spørsmål med et lagret svar hvis verdikt ble regnet mot den gamle fasiten. Begge krever at samme student svarer og redigerer i to faner/enheter samtidig; ingen data- eller sikkerhetsrisiko på tvers av brukere, bare studentens eget verdikt på akkurat det ene spørsmålet. Ingen kodeendring i `answer_question` eller `submit_short_answer`.

## 7. Implementasjonsoppgaver

1. `ARCHITECTURE-SPINE.md`: legg en ny linje i AD-9 sin Rule-seksjon som navngir `question_edit_detail`-unntaket (beslutning 5), slik Story 3.3 gjorde for AD-3.
2. Migrasjon: grants + fem RPC-er (inkl. `_material_trim`/`_material_normalise`), verifisert empirisk mot dev med to testbrukere — eierskap (begge retninger), alle `22023`-tilfeller (lengde, antall, type-mismatch), `23505` (duplikat, begge veier), `55000` (besvart spørsmål), `P0002`.
3. `features/material/edit-actions.ts`, `delete-actions.ts` (med `.select("id")`).
4. `features/material/components/edit-item-dialog.tsx`, `delete-item-button.tsx`.
5. Rediger-/Slett-knapper i `SummaryList`, `KeyConceptList`, `FlashcardList`.
6. `listQuestions` (med `hasAnswers`) + `QuestionList` (Rediger deaktivert når besvart) + ny rute `/documents/[documentId]/sporsmal`.
7. Nav-lenke i `app/documents/[documentId]/page.tsx` (ny `<li>` foran `StartQuizItem`, ingen endring i `MATERIAL_TABLES`/`STEP_ROUTES`).
8. `deferred-work.md`: legg til punktene i del 6 over.
9. Tester: enhets-/isolasjonstester for alle fem RPC-er (eierskap, alle feilkoder inkl. `23505`, type-gren, duplikat begge veier, `hasAnswers`), komponenttester, kildekode-skanningstest (ingen admin-klient i de nye Server Actions).
10. Manuell nettlestertesting + tre-reviewer-runde.

## 8. Spec Change Log

- v1 → v2: dev-agentens korrekthetsgjennomgang (8 tekniske punkter + 7 faktafeil F1–F7) innarbeidet. Fem nye/justerte beslutninger (9–13) fra brukerens valg: minimal spørsmål-liste uten fasit-nære felt (9); regenerering-sletter-redigeringer godtas som kjent begrensning til 5.1 (10); duplikatsjekk ved redigering følger generatorens egen regel (11); redigering av et besvart spørsmål blokkeres med ny `55000` (12); siste-ubesvarte-spørsmål-slettet-i-åpent-forsøk godtas som kjent begrensning (13). Eksakte lengdegrenser og en samlet feilkonvensjonstabell lagt til. Kappløpet mellom en redigering og en samtidig grounding-skriving er bevist lukket empirisk mot dev (16/16 scenarier) uten kodeendring i `runner.ts`.
- v2 → v2.1: dev-agentens avsluttende konsistenssjekk (empirisk mot dev: Postgres' `trim()`/`lower()` vs. JavaScripts `normaliseTerm`, og `question_answers` sine rettigheter) fant fem småfeil, ingen av dem en endring av noen beslutning: K1 (feiltabellen manglet `edit_summary_point` på `22023`-raden), K2 (duplikat skilt ut som egen kode `23505` i stedet for å dele `22023` med andre valideringsfeil — nødvendig for at UI skal kunne vise riktig tekst uten å tolke feilmeldingen), K3 (ny `_material_trim`/`_material_normalise`, siden Postgres' egen `trim()` ikke fjerner linjeskift/tab/andre Unicode-whitespace slik JavaScripts `.trim()` gjør — ville både lagret feil tekst og gitt en duplikatsjekk som avvek fra generatorens egen `normaliseTerm`), K4 (beslutning 11s ordlyd presisert: spørsmålstekst sjekkes mot alle andre spørsmål i dokumentet uansett type, ikke bare samme flervalg/kortsvar-type), K5 (ny inline UI-tekst for `55000`, for rasen der spørsmålet besvares i en annen fane mellom listevisning og «Lagre»). Bekreftet uendret, ingen handling: `.select("id")` på slette-handlingene, `55000`s samsvar med `answer_question`-konvensjonen, `badgeStateFor`s plassering, `MaterialShell` sine props, navigasjonslenken, og alle lengdegrensene.
- **Frosset blokk ved frys:** del 0–5 (beslutninger til og med Standardvalg). Del 6–8 (Grenser, Implementasjonsoppgaver, Change Log) er arbeidsdeler som oppdateres løpende, som i spec-ene for 3.2–3.4.
- 2026-11-25: v2.1 frosset (menneskelig godkjenning). Del 0–5 ligger i `<frozen-after-approval>`-blokken; `status: frozen`, `baseline_commit: '4ea1823'`.
- 2026-11-25: presisjonsrettelse av K3 i den frosne del 1 (menneskelig godkjenning, review B2/E5/V2 og V8), ikke en ny beslutning: hjelperne bruker en eksplisitt tegnklasse lik JavaScripts `\s` i stedet for Postgres sin `\s`, slik at «speiler `normaliseTerm` nøyaktig» faktisk stemmer (U+FEFF trimmes og slås sammen; U+0085 og U+001C–001F gjør ikke), og `edit_key_concept` lagrer begrepet med indre whitespace slått sammen, slik «samme som generering» sier. Migrasjonen `20261125115808_material_edit.sql` (ennå ikke committet) er rettet direkte og anvendt på nytt på dev.
- 2026-11-25: menneskelig beslutning (review V11): «Redigert av deg» skjules når merket allerede viser «Redigert før sjekken ble ferdig.» (pending, jobben ferdig, redigert); i alle andre redigerte tilstander vises den. Avvik fra AC-ens ordlyd «kortet viser «Redigert av deg»» i del 4 for akkurat denne tilstanden, for å unngå to linjer som sier det samme. Styres i `EditedByYou`; `badge-state.ts` er uendret.

## Implementasjonsnotater

- 2026-11-25, Oppgave 1: `ARCHITECTURE-SPINE.md` AD-9 har fått en «Exception (Story 4.1)»-linje under «Correct options and model answers are sent to the client only after the answer is submitted.», som navngir `question_edit_detail` som eneste slike lesested og at et besvart spørsmål ikke kan redigeres (`55000`).
- 2026-11-25, Oppgave 2 (pre-implementasjon): migrasjonen `20261125115808_material_edit.sql` er anvendt på dev (dry-run først) og `database.types.ts` regenerert (`tsc` 0). Valg utover spec-en: (a) hver edit-RPC låser raden med `for update` før validering; (b) `edit_key_concept`/`edit_question` tar `pg_advisory_xact_lock(hashtext('material_edit:' || document_id))` før duplikatsjekken, så to samtidige redigeringer av ulike rader ikke begge kan slippe gjennom med samme nye tekst; (c) hjelperne er også revoket fra `service_role`; (d) feltvalideringen i `edit_question` følger spec-rekkefølgen: spørsmålstekst (`22023`) → duplikat (`23505`) → typefeltene (`22023`). En midlertidig vitest-fil med to ekte testbrukere ga 13/13 (én kosmetisk assert på `proconfig`-formatet rettet i lesingen): rettigheter (fem RPC-er `security definer`, `search_path=""`, execute bare `authenticated`; hjelperne `security invoker`, bare eier; `anon`/`service_role` på RPC-ene og `authenticated` på hjelperne → `42501`; tabellene har nå `delete` for `authenticated`, fortsatt ingen insert/update, fasitkolonnene fortsatt stengt for select); alle fem RPC-ene (trim av `\n\t` og hardt mellomrom, `edited_by_user = true`, `source_pages`/`verification_status`/`unverified_reason`/`type` uendret, alle lengdegrenser på grensen og over, 4 alternativer/null-element/tomt/duplikat «Ja»≈« ja »/501 tegn, `correct_option` −1/4/null, felt fra feil type, duplikat `23505` på tvers av MC/SA og med store bokstaver, doble og harde mellomrom, egen rad tillatt, flashcards uten duplikatsjekk); `P0002` identisk (code, message, details, hint) for fremmed og ukjent id på alle fem; et svar gir `55000` før feltvalidering, en skip blokkerer ikke, `question_edit_detail` gir `hasAnswers: true`; sletting med brukerens sesjon: egen rad 1, fremmed 0 (rad beholdt), `anon` `42501`, kaskade fjerner `question_answers`, `question_skips` og `flashcard_marks`, og `weak_points` slutter å returnere det slettede spørsmålet. Kappløp svar ↔ redigering: (i) svar først i åpen transaksjon → redigeringen venter ~3,2 s på FK-låsen (`for key share` fra svarets insert) og får `55000` — riktig; (ii) **redigering først i åpen transaksjon → `answer_question` leser den gamle fasiten (ingen lås på spørsmålet), regner verdikt `incorrect`, venter ~3 s på FK-låsen og lagrer svaret etter at redigeringen er committet: spørsmålet ender redigert (`correct_option` 0) med et svar `chosen_option` 0 / `incorrect`** — se funn i statusrapporten. Testfilen er slettet; dev har 0 testbrukere og 0 testforsøk.
- 2026-11-25, implementasjon (Oppgave 3–9). **Oppgave 3:** `features/material/edit-actions.ts` (`editSummaryPoint`, `editKeyConcept`, `editFlashcard`, `editQuestion`, `getQuestionEditDetail`) og `delete-actions.ts` (`deleteSummaryPoint`, `deleteKeyConcept`, `deleteFlashcard`, `deleteQuestion`), begge `"use server"`, bare brukerens sesjon (`lib/supabase/server`). Zod på inndata (`z.guid()`; strenger ≤ 10 000 tegn som løs payload-grense — de eksakte grensene håndheves bare av RPC-ene; `editQuestion` tar en union på `type` og sender den andre typens felt som `null`) og på RPC-enes jsonb (ukjente nøkler strippes). `features/material/messages.ts` har tekstene og `editErrorMessage`: `23505` → «Dette finnes allerede i dokumentet.», `55000` → «Spørsmålet er besvart og kan ikke lenger redigeres.», alt annet (inkl. `28000`, uten innloggingslenke) → «Kunne ikke lagre. Prøv igjen.». Ny hjelper `features/material/item-paths.ts` leser elementets `document_id` (for spørsmål også `documents.course_id`) med brukerklienten og kaller `revalidatePath` på materialsiden, dokumentsiden og (bare spørsmål) kurssiden — etter en vellykket redigering, og før selve slettingen (raden er borte etterpå); feiler lesingen etter en lagring, oppdateres `/documents/[documentId]` (layout) og for spørsmål `/courses/[courseId]` i stedet. Sletting: `.from(table).delete().eq("id", id).select("id")`, 0 rader → den generiske teksten; en rad forhåndslesingen ikke ser (ukjent/fremmed) gir samme tekst uten delete-kall. Logging: hendelse + `userId`/`itemId`/`code`, aldri innhold. **Avvik:** (1) beslutning 9 sier at kildehenvisning og begrunnelse vises i Rediger-dialogen, men `question_edit_detail` returnerer dem ikke; `getQuestionEditDetail` leser derfor i tillegg `source_pages, verification_status, unverified_reason` med en vanlig select på brukerklienten (kolonnetilgang finnes), parallelt med RPC-en, som er uendret; begrunnelsen sendes bare mens spørsmålet er `unverified`. (2) Lastefeil i spørsmål-dialogen har egen tekst «Kunne ikke hente spørsmålet. Prøv igjen.» (ikke i del 5; «Kunne ikke lagre» passer ikke for en lesing). (3) Slettefeil bruker «Kunne ikke lagre. Prøv igjen.», slik del 3 krever. **Oppgave 4:** `components/edit-item-dialog.tsx` (felles `EditDialog` + `EditSummaryPointButton`/`EditKeyConceptButton`/`EditFlashcardButton`/`EditQuestionButton`), `delete-item-button.tsx` (`DeleteItemButton`, destructive «Slett»), pluss små `edited-by-you.tsx` og `item-footer.tsx`. Dobbeltklikkvern: en `busy`-ref (som `inFlight`/rename-dialogen) → ett actionkall; mens kallet går kan dialogen ikke lukkes (Esc, «Avbryt», utenfor), «Lagre»/«Slett» er `aria-disabled`/`aria-busy` og feltene `readOnly`; E5: et trykk utenfor innen 500 ms etter åpning lukker ikke. Feil vises inline (`role="alert"`, feltene får `aria-invalid`/`aria-describedby`), teksten beholdes. Skjemaet monteres bare mens dialogen er åpen, så det starter fra lagrede verdier ved hver åpning. Fokus: Radix fokuserer første felt; spørsmål-dialogen fokuserer «Spørsmål» når verdiene er lastet; etter vellykket sletting flyttes fokus til sidens `h1` (`tabindex=-1`), siden utløseren forsvinner. Den engelske stock-X-en er skjult (som rename-dialogen). Spørsmål-dialogen kaller `getQuestionEditDetail` først ved åpning («Laster …»); flervalg: «Spørsmål», fieldset «Svaralternativer» med fire Input «Alternativ 1–4», RadioGroup «Riktig svar» (elementer «Alternativ 1–4»), «Forklaring»; kortsvar: «Spørsmål» + «Fasitsvar»; kilden vises som ren tekst «Kilde: s. …» (ikke en klikkbar chip inni modalen) og begrunnelsen med `UnverifiedReason`; `hasAnswers` gir en låst tilstand med `55000`-teksten og bare «Avbryt». Feltene har `maxLength` fra del 1 og elementets `lang`. **Oppgave 5:** Rediger/Slett i en bunnrad ved siden av kildechipen (`ItemFooter`) i alle tre listene, ikke på den festede kopien i kildevisningen; «Redigert av deg» (`text-xs` muted) under merket når `editedByUser` (også på den festede kopien). `badge-state.ts`/`verification-badge.tsx` er uendret; et redigert `pending`-element etter endt jobb viser derfor både «Redigert før sjekken ble ferdig.» og «Redigert av deg». **Oppgave 6:** `listQuestions` (`QUESTION_LIST_SELECT` = nøyaktig de sju kolonnene, `unverified_reason: null` til `verificationOf`) + én egen lesing `question_answers.select("question_id").in("question_id", ids)` → `hasAnswers`; `QuestionList` (`<ol>`, `article aria-label="Spørsmål N"`, amber venstrekant når `unverified` som i de andre listene men uten begrunnelse, tom-tekst «Ingen spørsmål ennå.»); rute `app/documents/[documentId]/sporsmal/page.tsx`. **Oppgave 7:** `<li>` «Åpne spørsmålene» rett før `<StartQuizItem>`, betinget på `quizQuestionCount > 0`; `kinds`/`MATERIAL_TABLES`/`stepHref`/`STEP_ROUTES` urørt. **Oppgave 9:** nye `tests/isolation/material-edit.test.ts` (22, to ekte brukere), `tests/security/material-edit-migration.test.ts` (30), `tests/security/material-edit-structure.test.ts` (11), `tests/unit/material-edit-actions.test.ts` (36), `tests/unit/material-edit-dialogs.test.tsx` (22, jsdom). Endrede eksisterende tester: `quiz-structure.test.ts` tillater nå `question_answers` i `features/generation/queries.ts` (ny test låser det til én lesing av `question_id` i `listQuestions`); `tests/isolation/generation.test.ts` hadde to tester som påsto at sletting i materialtabellene nektes — de feilet allerede etter migrasjonen i Oppgave 2 (B sin delete gir nå 0 rader, ikke `42501`; eierens fire deletes ville faktisk slettet radene), og er rettet. Resultat: `tsc` 0, `lint` 0, `npm test` (build + vitest) 72 filer / 1408 tester grønne (før: 67 / 1286, hvorav 2 røde av grunnen over). Dev: 0 brukere på `@aistudybuddy-test.dev`.
- 2026-11-25, menneskelige avklaringer etter Oppgave 3–9: (1) «Redigert av deg» skjules når merket allerede viser «Redigert før sjekken ble ferdig.» (pending + jobben ferdig + redigert), siden de to linjene ville gjenta hverandre; i alle andre redigerte tilstander vises den som før. Styres i `features/material/components/edited-by-you.tsx` (`EditedByYou` tar nå `status`/`jobEnded`/`editedByUser` og bruker `badgeStateFor(...).editedLine`), `badge-state.ts` er uendret; ny `tests/unit/edited-by-you.test.tsx` dekker alle tilstander. (2) Bevisst valg: den festede kopien i kildevisningen har ingen Rediger-/Slett-knapper — redigering og sletting hører hjemme på listesidene; kildevisningen er for å lese kilden.
- 2026-11-25, review-rettelse av hjelperne (B2/E5/V2, V8): `20261125115808_material_edit.sql` er rettet direkte (ikke committet ennå). `_material_trim` og ny `_material_collapse` bruker den eksplisitte JS-`\s`-klassen; `_material_normalise` er `lower(_material_collapse(t))`; `edit_key_concept` lagrer begrepet med `_material_collapse`. På dev: de sju funksjonene droppet og delete-grantene revoket, `migration repair --status reverted 20261125115808`, dry-run, push, `database.types.ts` regenerert (`tsc` 0). Midlertidig differensialtest (slettet etterpå): for alle 25 tegn JS `/\s/u` treffer i BMP (U+0009–000D, U+0020, U+00A0, U+1680, U+2000–200A, U+2028, U+2029, U+202F, U+205F, U+3000, U+FEFF) og nær-treffene U+0085, U+001C–001F, U+200B, U+180E, U+2060 ga `_material_trim`/`_material_collapse`/`_material_normalise` nøyaktig samme resultat som `.trim()`, `.trim().replace(/\s+/gu, " ")` og `normaliseTerm` (35/35, inkl. `ØÆÅ ÉÜ` → `øæå éü`); via RPC-ene: BOM rundt «Fotosyntese» gir `23505`, U+0085 foran «Celle» er ikke duplikat (som i JS), en verdi av bare BOM/U+3000/U+2028 gir `22023`, « Celle\n\n  vegg　 » lagres som «Celle vegg», «CELLE  VEGG» gir `23505`, «æøå-BEGREP» mot «ÆØÅ-begrep» gir `23505`, `authenticated` får `42501` på `_material_collapse`. Merknad: `lower()` er avhengig av kollasjon — tekst med kollasjon `"C"` (f.eks. fra `convert_from`) senkes bare for ASCII; kolonner og RPC-parametre har `"default"` (ICU) og senkes riktig. Dev har 0 testbrukere.
- 2026-11-25, review V10 (presisering, ikke en ny tillatelse): AD-9-linjen i `ARCHITECTURE-SPINE.md` sier nå at UI-et kaller `question_edit_detail` bare når studenten trykker «Rediger», og at et direkte RPC-kall før svar er akseptert fordi det bare gir studentens egen fasit for sitt eget spørsmål. Rettighetene er uendret (execute bare `authenticated`, bundet til `auth.uid()`).
- 2026-11-25, review E1: at «Lagre» uten endring lukker dialogen uten noe kall (og dermed uten å sette `edited_by_user`) er en tolkning av beslutning 6 — en no-op er ikke en lagring — ikke en endring av den frosne teksten; «uten endring» sammenlignes etter samme trimming som serveren (JS `.trim()`, for begrepet også indre whitespace slått sammen, alternativene hvert for seg, og for spørsmål bare typens egne felt pluss riktig svar).
- 2026-11-25, patchrunde (Pass 1-radene «rettes nå»). Valg og avvik: (1) `EditResult` sin feilgren har fått et valgfritt `code` (`"duplicate"` for `23505`, `"answered"` for `55000`), slik at dialogen kan sette `aria-invalid` bare på riktig felt og låse spørsmål-dialogen uten å tolke feilteksten; tekstene er uendret. (2) E2: `P0002` fra en edit-RPC og en rad slette-handlingens forhåndslesing ikke ser, oppdaterer med layout-fallbacken (`/documents/[documentId]` layout, for spørsmål også `/courses/[courseId]`) — den nevner ingen id, så en fremmed id avslører ingenting; 0 slettede rader etter en vellykket forhåndslesing oppdaterer elementets egne sider (stedet er kjent). E3 oppdaterer spørsmålets egne sider via `itemPlace` (med layout-fallback); E9 bruker layout-fallbacken. (3) B1/E4: `listQuestions` henter nå `answers:question_answers(count)` som innebygd aggregat på `questions`-spørringen (ett tall per spørsmål, ingen svarkolonne, ingen egen lesing av `question_answers`); aliaset gjør at `question_answers` nevnes én gang i `features/generation/queries.ts`, som `quiz-structure.test.ts` fortsatt låser. (4) E8: radioknappene beskrives av en `hidden` kopi av alternativteksten (ikke `sr-only`, som ville blitt lest to ganger i lesemodus; et skjult element teller likevel når det refereres av `aria-describedby`), fordi en `aria-describedby` rett til et merket `<input>` gir etiketten «Alternativ N» i flere implementasjoner, ikke verdien. (5) E3: i låst tilstand etter `55000` flyttes fokus til «Avbryt» (skjemaet som hadde fokus forsvinner). (6) B4a: den besvarte «Rediger» har `aria-disabled="true"` og samme `aria-disabled:`-stil som «Lagre», ingen `disabled`, ingen handler, ingen `DialogTrigger`. (7) V12 bekreftet beslutning 13 slik den står: etter at det siste ubesvarte spørsmålet er slettet gir «Svar» på det `MESSAGE_QUESTION_NOT_FOUND` (P0002, «last siden på nytt»), «Hopp over» likeså, en gjentakelse av det besvarte spørsmålet avslutter ikke forsøket, og etter omlasting er alle gjenværende spørsmål håndtert mens forsøket ikke er ferdig — tilstanden `quiz-session.tsx` viser som `MESSAGE_QUIZ_GONE`; `finished_at`/`score`/`total` forblir `null`. `markFlashcard` på et slettet kort gir `MESSAGE_CARD_NOT_FOUND` (FK `23503`) og lagrer ingenting. Ingen avvik fra del 6 funnet, ingen produktkode endret for V12. Migrasjonen og databaseskjemaet er ikke rørt i denne runden.
- 2026-11-25, koordinatorens verifisering etter patchrunden: E3-rettelsen virket i jsdom (revalideringen er mocket der), men ikke i nettleseren — se Pass 2, E3. `EditDialog` har fått `locked` (brukt av `EditQuestionButton`), og den låste knappen og dialogen deler én `buttonRef` for fokus etter lukking. Første fulle `npm test` etter patchrunden ga 3 røde (`tests/auth/auth-flows.test.ts`, `tests/isolation/courses.test.ts`) med `Sign-up failed: over_request_rate_limit` (Supabase Auths registreringsgrense per IP, rett etter agentens egen fulle kjøring), ikke en kodefeil; gjentatt kjøring etter nullstilling ga 73 filer / 1462 tester grønne.

## Review Triage Log

Pass 1 (2026-11-25). B = blind hunter, E = edge-case hunter, V = verification gap. 27 funn (B1–B4, E1–E11, V1–V12); ingen funn i tilgangskontroll, lekkasje mellom brukere eller sletting av andres rader. Verdikter på de fem navngitte risikoene: **(A)** alle tre: SAFE/tilstrekkelig — alle fem RPC-er sjekker `auth.uid()` og eierskap før all validering, identisk `P0002` for fremmed/ukjent, et fremmed id tar verken rad- eller advisory-lås, `hasAnswers` kan bare treffe eierens svar (sammensatt FK), `getQuestionEditDetail`s ekstra lesing går gjennom RLS, execute bare `authenticated`, hjelperne stengt; alle tre merket at «called only when the student clicks Rediger» bare håndheves av UI (V10). **(B)** CORRECT for praktisk input; SQL-`\s` (ICU) og JS-`\s` er uenige om U+FEFF, U+0085, U+001C–001F (B2/E5), uten bevis mot JS-reglene (V2), og lagret begrep slår ikke sammen indre mellomrom slik generering gjør (V8); ingen vei til `23514`. **(C)** SAFE — besvart Rediger rendres uten `DialogTrigger`, serveren gir `55000` før feltvalidering; svakheter E3/E4, tautologisk test V5. **(D)** SAFE — grant-en begrenses av `<tabell>_owner_all`, kaskadene går via sammensatte `(id, user_id)`-FK-er; via Server Action svakere bevist (V9). **(E)** stort sett riktig; B4, E7, E8, E11; fokus bare smoketestet (V1).

Beslutningsnøkkel i Rute: **dev-triage, godkjent** = orkestratorens forslag godkjent av menneske 2026-11-25; **menneske, korrekthetsrettelse** = menneskelig beslutning 2026-11-25 som retter en presisjon i spec/arkitektur; **menneske, produktvalg** = menneskelig produktbeslutning 2026-11-25.

| # | Funn | Dom | Bevis | Rute |
|---|------|-----|-------|------|
| E1 | «Lagre» uten endring setter likevel `edited_by_user = true`: elementet tas permanent ut av grounding («Ikke sjekket» for alltid) eller får «Redigert av deg» uten endring | middels | `edit-item-dialog.tsx:156-174`; migrasjonen setter `edited_by_user = true` i alle fire skrive-RPC-er; `runner.ts:217, 316` | rettes nå — dialogen lukkes uten kall når ingen felt er endret etter trimming (og normalisering der relevant) mot åpningsverdiene; tolkning av beslutning 6 (no-op er ikke en lagring) — **menneske, korrekthetsrettelse** |
| B2 = E5 ≈ V2 | `_material_trim`/`_material_normalise` (`\s` = ICU) avviker fra JS `.trim()`/`normaliseTerm`: U+FEFF trimmes ikke, U+0085 og U+001C–001F gjør; usynlig BOM slipper forbi duplikatsjekken, en verdi som bare er BOM lagres; ingen differensialtest | lav (V2 middels) | migrasjonen `:39, :51`; `lib/ai/key-concepts.ts:95`; `material-edit.test.ts` dekker bare mellomrom, `\n`, `\t`, U+00A0 | rettes nå — migrasjonen (ikke committet) rettes direkte med eksplisitt tegnklasse lik JS-`\s` (inkl. U+FEFF, uten U+0085/U+001C–001F), re-push til dev, ny empirisk sjekk; K3-teksten i del 1 presiseres — **menneske, korrekthetsrettelse** |
| V8 | `edit_key_concept` lagrer begrepet bare trimmet; generering slår også sammen indre mellomrom (strider mot «samme som generering») | lav | `lib/ai/key-concepts.ts:112`; migrasjonen `:128, :151` | rettes nå — begrepet lagres trimmet og med indre mellomrom slått sammen — **menneske, korrekthetsrettelse** |
| V10 | AD-9-linjen sier at `question_edit_detail` kalles «only when the student clicks Rediger», men det håndheves bare av UI; et direkte RPC-kall gir studentens egen fasit når som helst | lav | `ARCHITECTURE-SPINE.md` AD-9; migrasjonen `:392` | presisering — linjen omformuleres til «UI-et kaller den bare når …», og et direkte kall før svar er akseptert fordi det bare gir studentens egen fasit; ingen ny tillatelse — **menneske, korrekthetsrettelse** |
| B3 | En åpen quizfane viser alternativene fra innlastingen; redigeres spørsmålet i en annen fane, rettes svaret mot den nye fasiten — vinduet er hele den åpne økten | lav | migrasjonen `:292-294` blokkerer bare ved eksisterende svar; `answer_question` retter mot lagret fasit | kjent begrensning — del 6 og `deferred-work.md` — **menneske, produktvalg** |
| E6 | Dialogen kan ikke lukkes mens et kall pågår, og har ingen klienttimeout; et kall som henger låser brukeren og køer neste Server Action | lav | `edit-item-dialog.tsx:78-82, 98-102`; `delete-item-button.tsx:59-63` | kjent begrensning — samme som Story 3.4 E6 og omdøp-dialogen; del 6 og `deferred-work.md` — **menneske, produktvalg** |
| E10 | Klientens `maxLength` teller UTF-16-enheter, databasen kodepunkter | lav | `messages.ts` `FIELD_MAX`; `edit-item-dialog.tsx:213` | ingen endring — aldri mer tillatende enn databasen — **menneske, produktvalg** |
| B1 = E4 | `listQuestions` leser alle svarrader for `hasAnswers`; `max_rows = 1000` kan kutte stille (Rediger vises aktiv; serveren nekter likevel) og lesingen vokser med hvert forsøk | lav | `features/generation/queries.ts:443-449`; `supabase/config.toml:18` | rettes nå — én avgrenset spørring som bare gir besvarte `question_id`-er — **dev-triage, godkjent** |
| B4a ≈ V5 | Besvart Rediger bruker native `disabled`: ute av tab-rekkefølgen, hintet leses ikke opp ved tabbing; testen av omgåelse er tautologisk | lav | `edit-item-dialog.tsx:409`; `material-edit-dialogs.test.tsx:298-307` | rettes nå — `aria-disabled` uten handler/`DialogTrigger`; ikke-tautologisk test (fjernet `disabled`, klikk/Enter, ingen dialog, ingen kall) — **dev-triage, godkjent** |
| B4b = E7 ≈ V6 | Enhver feil setter `aria-invalid` på alle felt, også ved nettverksfeil og ved en `23505` som bare gjelder ett felt; bare ett felt er testet | lav | `edit-item-dialog.tsx:178, 216-217`; `material-edit-dialogs.test.tsx:154` | rettes nå — `aria-invalid` bare på feltet feilen gjelder, `aria-describedby` til varselet; tester for alle felt i begrep- og spørsmålsdialogen — **dev-triage, godkjent** |
| E2 | Element slettet i en annen fane: evig «Kunne ikke lagre. Prøv igjen.», kortet blir stående | lav | `edit-actions.ts:136-139`; `delete-actions.ts:38-41, 47-50` | rettes nå — sidene oppdateres også ved `P0002`/0 rader, samme tekst — **dev-triage, godkjent** |
| E3 | Etter `55000` er skjemaet fortsatt aktivt og listen oppdateres ikke | lav | `edit-item-dialog.tsx:156-174`; `edit-actions.ts:136-139` | rettes nå — låst tilstand (bare «Avbryt») og oppdatering av spørsmålssidene — **dev-triage, godkjent** |
| E9 | Ugyldig RPC-svar etter vellykket skriving gir feiltekst og ingen oppdatering | lav | `edit-actions.ts:141-145` | rettes nå — sidene oppdateres også i denne grenen — **dev-triage, godkjent** |
| E8 | Radioknappene for «Riktig svar» heter bare «Alternativ 1–4»; skjermleser sier ikke hvilket svar | lav | `edit-item-dialog.tsx:593-602` | rettes nå — `aria-describedby` fra hver radio til alternativets tekstfelt — **dev-triage, godkjent** |
| E11 | Lange ord/URL-er i listene kan gi horisontal rulling på 320 px | lav | `question-list.tsx:34-35` (samme mønster i de andre listene) | rettes nå — `min-w-0 break-words` på tekstavsnittene — **dev-triage, godkjent** |
| V1 | Fokus bare smoketestet: første felt ved åpning, «Spørsmål» etter lasting, tilbake til Rediger etter Esc/Avbryt/lagring | middels | `material-edit-dialogs.test.tsx` (bare h1 ved `:347`) | rettes nå — jsdom-tester av `document.activeElement` — **dev-triage, godkjent** |
| V3 | Koblingen liste → riktig action og id er ikke testet (bare antall knapper) | middels | `material-edit-dialogs.test.tsx:370-404` | rettes nå — per liste: Slett kaller riktig delete med elementets id; Rediger forhåndsutfyller og kaller riktig edit — **dev-triage, godkjent** |
| V4 | Hjelpernes rettigheter og RPC-attributtene bare sjekket statisk | lav | `material-edit-migration.test.ts`; `material-edit.test.ts:317` | rettes nå — isolasjonstest: `authenticated` kan ikke kalle hjelperne — **dev-triage, godkjent** |
| V7 | `FIELD_MAX` er kopierte tall, ikke knyttet til `lib/ai/schemas.ts` | lav | `messages.ts:47-57` | rettes nå — test mot spec-tabellen og `lib/ai`-konstantene + `maxLength` på alle felt — **dev-triage, godkjent** |
| V9 | Sletting av ukjent/fremmed id via Server Action og duplikat i `editQuestion` bare mock-testet | lav | `delete-actions.ts:37-47`; `material-edit-actions.test.ts:152-165, 342-352` | rettes nå — isolasjonstester mot ekte RPC/RLS — **dev-triage, godkjent** |
| V11 | Den menneskelige beslutningen om «Redigert av deg» står bare i Implementasjonsnotater | lav | `edited-by-you.tsx`; Implementasjonsnotater | rettes nå — linje i Spec Change Log — **dev-triage, godkjent** |
| V12 | Sletting under åpen quiz/repetisjon (beslutning 13, del 6) ikke testet for en brukersletting | lav | `quiz-session.test.tsx:653-707` og `review-session.test.tsx:338` dekker bare regenerering | rettes nå — isolasjonstest: slett siste ubesvarte spørsmål i et åpent forsøk og et kort under repetisjon, forventet feilkode/tekst, poeng uendret — **dev-triage, godkjent** |

Pass 2 (2026-11-25, patchrunde), status per rettet rad:

- **E1** — rettet. `edit-item-dialog.tsx`: `SaveForm` tar `unchanged`; hvert skjema sammenligner mot åpningsverdiene etter serverens trimming (`trimmed` = JS `.trim()`, `collapsed` for begrepet, hvert alternativ, riktig svar, typens felt) og lukker uten kall. Bevis: `material-edit-dialogs.test.tsx` «E1: …» (5 tester: uendret og bare-whitespace gir 0 kall for sammendrag, begrep, kort, flervalg, kortsvar; reell endring, også bare store/små bokstaver i begrepet eller bare ny riktig-svar-radio, kaller).
- **B2 = E5 ≈ V2** — migrasjonen rettet av koordinatoren; permanent bevis lagt til: `material-edit.test.ts` «V2/V8 …» (alle 25 JS-`\s`-tegn i BMP + U+0085, U+001C–001F, U+200B gjennom `edit_summary_point` = JS `.trim()`, og gjennom `edit_key_concept`: `23505` nøyaktig når `normaliseTerm` sier likt); `material-edit-migration.test.ts`: tre hjelpere, eksplisitt klasse, ingen bar `\s`, ingen U+0085/U+001C–001F, alle tre revoket.
- **V8** — migrasjonen rettet av koordinatoren; bevis: samme differensialtest sjekker at lagret begrep (RPC-svar og rad) = JS `.trim().replace(/\s+/gu, " ")`, og at Æ/Ø/Å mot æ/ø/å gir `23505` (begrep og spørsmål); `material-edit-migration.test.ts` «edit_key_concept stores the collapsed term».
- **V10** — utført av koordinatoren (AD-9-ordlyden); ingen endring i denne runden.
- **B1 = E4** — rettet. `listQuestions` bruker `answers:question_answers(count)` innebygd i `questions`-spørringen (ett tall per spørsmål, ingen svarkolonne). Bevis: `material-edit.test.ts` «B1/E4 …» (1001 svar på første spørsmål skjuler ikke svaret på det andre); `quiz-structure.test.ts` og `material-edit-structure.test.ts` låser den nye spørringen og at `question_answers` aldri leses direkte.
- **B4a ≈ V5** — rettet. Besvart «Rediger» har `aria-disabled="true"`, i tab-rekkefølgen, `aria-describedby` til hintet, ingen handler/`DialogTrigger`/`aria-haspopup`. Bevis: «answered in the list: Rediger is aria-disabled, focusable, …» (Tab når knappen; uten noe `disabled`-attributt gir klikk, Enter og Space ingen dialog og ingen `getQuestionEditDetail`).
- **B4b = E7 ≈ V6** — rettet. `aria-invalid` bare på begrep-/spørsmålsfeltet ved `23505`, ingen ved andre feil; alle felt beholder `aria-describedby` til varselet. Bevis: begrep-testen «a failure (%s) …» (duplikat og generisk) og «B4b/E7 …» for flervalg og kortsvar (alle tekstfelt sjekket, duplikat og generisk); kort-testen «a rejected action call …» (ingen `aria-invalid`).
- **E2** — rettet. `P0002` fra edit-RPC og usynlig rad ved sletting → layout-fallback; 0 slettede rader → elementets sider; samme tekst. Bevis: `material-edit-actions.test.ts` «E2: P0002 …», «E2: 0 deleted rows …», «E2: an unknown or foreign row …».
- **E3** — rettet. `55000` i spørsmål-dialogen bytter til låst tilstand (55000-teksten, bare «Avbryt», fokus på «Avbryt»); serveren oppdaterer spørsmålets sider. Bevis: «E3: 55000 on save switches to the locked state …» (jsdom) og «E3: 55000 refreshes the Question's pages …» (action). **Koordinatorens nettlesersjekk fant en feil i denne rettelsen:** revalideringen etter `55000` rendret listen på nytt med `hasAnswers = true`, og `EditQuestionButton` byttet da til den låste knappen uten dialog, så den åpne dialogen forsvant uten melding og fokus havnet på `<body>`. Rettet i `EditDialog` (`locked`-prop): dialogen holdes montert mens den er åpen, den låste knappen vises bare når dialogen er lukket, og `onCloseAutoFocus` flytter fokus til den «Rediger»-knappen som finnes etter ny rendring. Bevist av jsdom-testen «E3 in the real app: … the dialog stays, locked, and Avbryt moves focus to the aria-disabled Rediger» og i nettleser (dialogen står med 55000-teksten og bare «Avbryt», fokus på «Avbryt»; etter «Avbryt» er «Rediger» `aria-disabled` og har fokus; spørsmålet uendret i databasen).
- **E9** — rettet. Ugyldig RPC-svar etter skriving → layout-fallback, generisk tekst. Bevis: «E9: an invalid jsonb …».
- **E8** — rettet. Hver «Riktig svar»-radio har `aria-describedby` til en skjult kopi av alternativteksten; navnene er fortsatt «Alternativ N». Bevis: «E8: …» (beskrivelse = alternativteksten, følger redigering).
- **E11** — rettet. `min-w-0 break-words` på teksten i `QuestionList`, `SummaryList`, `KeyConceptList` (`dt` og definisjonen) og `FlashcardList` (forside-kolonnen og baksiden). Bevis: ingen automatisk test (layout); verifiseres i koordinatorens nettleser­sjekk på 320 px.
- **V1** — rettet. Bevis: «V1: focus» (første felt ved åpning for sammendrag/begrep/kort, «Spørsmål» etter lasting, fokus tilbake på «Rediger» etter Esc, «Avbryt» og vellykket lagring).
- **V3** — rettet. Bevis: «V3: list wiring …» for `SummaryList`, `KeyConceptList`, `FlashcardList`, `QuestionList` (Slett + bekreft kaller riktig delete med elementets id; Rediger forhåndsutfylt fra elementet, Lagre etter endring kaller riktig edit med id-en).
- **V4** — rettet. Bevis: `material-edit.test.ts` «V4: …» (`authenticated` får `42501` på `_material_trim`, `_material_collapse`, `_material_normalise`).
- **V7** — rettet. Bevis: `material-edit-actions.test.ts` «FIELD_MAX (review V7)» (lik spec-tabellen og `lib/ai/schemas.ts`-konstantene inkl. sammendragets 4000) og `material-edit-dialogs.test.tsx` «V7: maxLength on every field».
- **V9** — rettet. Bevis: `material-edit.test.ts` «V9: …» (alle fire delete-handlinger og alle fire edit-handlinger + `getQuestionEditDetail`: ukjent og fremmed id gir identisk generisk resultat, fremmed rad uendret; `editQuestion` med duplikat → «Dette finnes allerede i dokumentet.»).
- **V11** — utført av koordinatoren (linje i Spec Change Log); ingen endring i denne runden.
- **V12** — rettet (bare tester; atferden stemmer med beslutning 13/del 6). Bevis: `material-edit.test.ts` «V12: …» (svar og «Hopp over» på slettet spørsmål → `MESSAGE_QUESTION_NOT_FOUND`, forsøket kan ikke avsluttes, `loadQuiz` gir tilstanden som vises som `MESSAGE_QUIZ_GONE`, poeng `null`; `markFlashcard` på slettet kort → `MESSAGE_CARD_NOT_FOUND`).

## Verifisering

- **Prod, menneskelig verifisering (2026-11-25):** i ekte nettleser mot prod (`aistudybuddy-plum.vercel.app`), med en ekte bruker og et ekte dokument, etter migrasjonen `20261125115808_material_edit.sql` (prod 22/22) og merge `3506d99` (Vercel success):
  - **Sammendrag:** redigering med endring ga «Redigert av deg» og riktig merketekst; «Redigert før sjekken ble ferdig.» vist riktig for et pending og redigert element; sletting virket.
  - **Nøkkelbegrep:** duplikat («DATABASE» mot eksisterende «database») ga «Dette finnes allerede i dokumentet.», bekreftet med skjermbilde.
  - **Flashcard:** redigering virket; et slettet kort forsvant fra repetisjonen.
  - **Spørsmål:** `/sporsmal` viser ingen fasit; flervalg-dialogen viste alternativer, riktig svar og forklaring korrekt; kortsvar-dialogen viste «Fasitsvar» korrekt; besvarte spørsmål viste «Besvart — kan ikke redigeres» for alle fire synlige spørsmål.
  - **Sletting av et besvart spørsmål:** spørsmålet forsvant både fra quizen (fra 10 til 9 spørsmål) og fra svake punkter på kurssiden.
- **Automatiske tester (2026-11-25, etter patchrunden):** `npm test` (bygg + vitest, inkl. isolasjonstester mot dev) 73 filer / 1462 tester grønne; `npx tsc --noEmit` 0; `npm run lint` 0; `npm run test:e2e` 1/1 (31,0 s test, 53,0 s totalt, falsk server `keyMismatch: 0`).
- **Database:** pre-implementasjon på dev 13/13 og kappløpsbevis (grounding mot redigering 16/16 lukket; svar mot redigering dokumentert som kjent begrensning); hjelperne bevist identiske med JavaScript for alle mellomromstegn (35/35, og permanent i `material-edit.test.ts` «V2/V8»); prod: dry-run viste bare `20261125115808_material_edit.sql`, ekte push ga 22/22 uten avvik, lesesjekk av rettighetene i prod lik dev; dev 22/22.
- **Nettleser mot dev (2026-11-25):** smoketest 26/26 etter implementasjonen, og målrettet sjekk etter patchrunden (E1 lagre uten endring, E3 låst tilstand etter `55000` med dialogen montert gjennom revalideringen, B4a `aria-disabled` nåbar med Tab, B4b, E8, E11 ved 320 px, fokus etter Esc og lagring), alt grønt.
