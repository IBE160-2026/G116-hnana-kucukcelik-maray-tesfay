---
spec: spec-7-3-kostnads-og-kvalitetsoversikt-per-generering
stories: ["7.3 Kostnads- og kvalitetsoversikt per generering"]
epic: 7
status: frozen
baseline_commit: 'd825a08'
version: v2
frs: [FR19]
nfrs: [NFR8, NFR12]
ads: [AD-3, AD-6, AD-7, AD-8, AD-13]
ux: []
---

# Story 7.3 — Kostnads- og kvalitetsoversikt per generering

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## 1. Formål og omfang

Som prosjekteier skal jeg kunne se dette for hver Generation Job:
- varighet;
- tokenbruk;
- estimert kostnad;
- eventuell feilårsak;
- andel uverifiserte elementer.

Formålet er å dokumentere kostnad og kvalitet i porteføljen (PD-2/PD-3), og å kunne begrunne et eventuelt modellvalg mellom Haiku 5.5 og Sonnet 5.5 (se Deferred-seksjonen i `ARCHITECTURE-SPINE.md`).

Dette er ikke en funksjon for studenten:
- ingen ny rute;
- ingen ny UI-komponent;
- ingen ny RPC som `authenticated` kan kalle.

Leveransen består av én migrasjon (to kolonner og et view), en liten endring i runneren, og et frittstående Node-skript som utvikleren kjører selv fra terminalen. Skriptet bruker samme metode som de ad hoc-skriptene mot Management API som er brukt gjennom prosjektet: read-only, med `read_only: true`.

**Omfang:** AC2 nevner at «SM-2 manual review og modellvalget … er gjort». Det er en manuell gjennomgang som brukeren selv gjør senere (leser 50 genererte spørsmål), ikke noe som kodes. Story 7.3 er ferdig når verktøyet (viewet og skriptet) finnes, er korrekt og er verifisert. Selve SM-2-gjennomgangen og modellvalget gjør brukeren etterpå, med dette verktøyet, utenfor denne storyens leveranse.

## 2. Beslutninger

**Beslutning 1 (brukerens valg, etter at et avvik mellom arkitektur og kode ble oppdaget):** andelen uverifiserte elementer per jobb lagres varig på selve jobbraden. Den beregnes ikke live fra materiellet som finnes nå.

*Bakgrunn:*
- `ARCHITECTURE-SPINE.md` (AD-7) sier i dag at `ai_calls` er kilden til «the per-job flagged share (FR-19)». Det stemmer ikke. Andelen finnes bare som en `console.info`-linje (`grounding_flagged_share`) i `runGroundingStep` (`features/generation/runner.ts`), og lagres ikke i databasen.
- `replace_material` sletter alt materiell for et dokument ved regenerering. Bare 2 av 8 jobber på dev har materiell igjen. Et view som leste materiellet som finnes nå, ville gitt feil eller manglende tall for alle regenererte jobber.

*Løsning:*
- To nye kolonner på `generation_jobs`, begge `integer` og nullbare: `grounded_checked_count` og `grounded_flagged_count`.
- Begge settes én gang, i samme UPDATE som legger `"grounding"` til i `steps_done`.
- NULL betyr «ikke sjekket», og må aldri forveksles med «0 flagget av 0 sjekket». Kolonnene er NULL i disse tilfellene:
  - grounding er hoppet over på grunn av språk (`canGround` er false);
  - grounding er ikke planlagt for jobben (jobber fra før Story 2.5 har `planned_steps` uten `grounding`);
  - grounding er ikke nådd ennå, eller jobben feilet før grounding;
  - jobben er fra før migrasjonen (A1).
- CHECK-regler:
  - begge er NULL, eller begge er satt;
  - hver av dem er `>= 0` når den er satt;
  - `grounded_flagged_count <= grounded_checked_count`.

Dette retter samtidig den feilaktige påstanden i AD-7. `ARCHITECTURE-SPINE.md` oppdateres til å beskrive den nye mekanismen (oppgave 7).

**Beslutning 2 (brukerens valg):** leveransen er et database-view og et lite formateringsskript, ikke bare viewet.

*Løsning:*
- Et nytt, read-only view `public.generation_job_report` (§5.1) er datakilden.
- Et nytt skript `scripts/generation-job-report.mjs` (prosjektets første fil i en `scripts/`-mappe) spør viewet via Supabase Management API:
  - samme mønster som de tidligere ad hoc-skriptene: `fetch` mot `https://api.supabase.com/v1/projects/{ref}/database/query`;
  - `read_only: true`;
  - `Authorization: Bearer $SUPABASE_ACCESS_TOKEN`.
- Skriptet skriver en lesbar tabell til stdout, klar til å limes inn i PD-2/PD-3-rapporten.

**Beslutning 3 (brukerens valg):** oversikten gjelder bare per Generation Job, slik AC-en sier.
- Ingen egne totaler for `feedback`- eller `qa`-kall. De har alltid `job_id = null` og kan ikke knyttes til en jobb.
- Trenger PD-2/PD-3-rapporten slike totaler senere, spørres `ai_calls` direkte ad hoc, som i tidligere kostnadsundersøkelser. Det bygges ikke inn her.

**Beslutning 4 (brukerens valg):** skriptet kan pekes mot både dev og prod med et eksplisitt prosjekt-ref-argument, og alltid med `read_only: true`.

*Løsning:*
- Bruk: `node scripts/generation-job-report.mjs [project-ref]`.
- Uten argument brukes `SUPABASE_DEV_PROJECT_REF`. Mangler den også, stopper skriptet med en feilmelding.
- Et eksplisitt argument overstyrer, for eksempel `"$SUPABASE_PROD_PROJECT_REF"` fra `.env.prod.local`.
- Skriptet skriver alltid øverst hvilken ref det spør mot. Når ref-en ikke er `SUPABASE_DEV_PROJECT_REF`, eller den ikke er satt, skriver det også advarselen «Spør PROD — read-only».
- `SUPABASE_ACCESS_TOKEN` er et token på kontonivå og leses fra miljøet. Det ligger i `.env.local`, ikke i `.env.prod.local`.
- Agenten kjører aldri skriptet mot prod uten et eksplisitt ja.

**Beslutning 5:** viewet er aldri tilgjengelig for `anon` eller `authenticated`. Dette er ingen app-funksjon og trenger derfor ikke noe AD-3-unntak: ingen import av admin-klienten i app-koden, ingen Server Action og ingen RPC som klienten kan kalle. Det håndheves i migrasjonen og låses med en isolasjonstest mot dev (§5.4).

## 3. Avvik fra AC-ens ordlyd

**A1: Ingen tall for jobber fra før migrasjonen.**
- Disse jobbene viser `grounded_checked_count` og `grounded_flagged_count` = NULL for alltid. Det gjelder også jobber der materiellet allerede er regenerert bort. Tallene er ikke lagret noe sted og kan ikke gjenopprettes.
- Dette gjelder alle 8 jobbene på dev i dag.
- Etter at migrasjonen er i prod, får alle nye jobber varige og korrekte tall, uansett senere regenerering. Det gjøres ingen backfill.

**A2:** SM-2-gjennomgangen og modellvalget (AC2) ligger med vilje utenfor denne storyens leveranse (§1).

## 4. Akseptansekriterier (Gherkin)

**Gitt** `ai_calls` og jobbradene
**Når** oversikten åpnes (et database-view eller et skript; ikke noe dokumentinnhold logges)
**Så** viser hver Generation Job varighet, tokenbruk, estimert kostnad, eventuell feilårsak og andel uverifiserte elementer (NFR8, FR19)

**Gitt** oversikten
**Når** SM-2-gjennomgangen og modellvalget i Deferred-seksjonen i arkitekturen er gjort
**Så** støtter tallene beslutningen om å beholde Haiku 5.5 eller bytte til Sonnet 5.5, og de registreres som PD-2- og PD-3-materiale (NFR12). Denne delen er en manuell oppfølging utenfor kodeleveransen (A2).

</frozen-after-approval>

## 5. Teknisk utforming

### 5.1 Migrasjonen

Ny fil `supabase/migrations/<timestamp>_generation_job_quality.sql`. Timestampen må være nyere enn `20261201170000_qa_calls.sql`, som er den nyeste i dag.

```sql
alter table public.generation_jobs
  add column grounded_checked_count integer,
  add column grounded_flagged_count integer;

alter table public.generation_jobs
  add constraint generation_jobs_grounded_pair_check
    check ((grounded_checked_count is null) = (grounded_flagged_count is null)),
  add constraint generation_jobs_grounded_checked_check
    check (grounded_checked_count is null or grounded_checked_count >= 0),
  add constraint generation_jobs_grounded_flagged_check
    check (grounded_flagged_count is null or grounded_flagged_count >= 0),
  add constraint generation_jobs_grounded_flagged_le_checked_check
    check (grounded_flagged_count is null or grounded_flagged_count <= grounded_checked_count);

-- security_invoker, as weak_points: the caller's rights and RLS apply. The
-- readers that are meant to read this (service_role, the Management API's
-- supabase_read_only_user) both bypass RLS and see every job.
create view public.generation_job_report
with (security_invoker = true)
as
select
  j.id as job_id,
  j.user_id,
  j.document_id,
  j.status,
  j.created_at,
  j.finished_at,
  -- bigint: a job retried weeks later would overflow integer (24.8 days in ms).
  (extract(epoch from (coalesce(j.finished_at, j.heartbeat_at) - j.created_at)) * 1000)::bigint
    as wall_duration_ms,
  j.failure_code,
  j.failure_reason,
  j.retry_count,
  j.conflict_retry_count,
  coalesce(c.call_count, 0) as call_count,
  coalesce(c.input_tokens, 0) as input_tokens,
  coalesce(c.output_tokens, 0) as output_tokens,
  coalesce(c.cache_creation_input_tokens, 0) as cache_creation_input_tokens,
  coalesce(c.cache_read_input_tokens, 0) as cache_read_input_tokens,
  coalesce(c.cost_estimate_usd, 0) as cost_estimate_usd,
  coalesce(c.sum_call_duration_ms, 0) as sum_call_duration_ms,
  j.grounded_checked_count,
  j.grounded_flagged_count,
  case
    when j.grounded_checked_count is null then null
    when j.grounded_checked_count = 0 then null   -- U1: 0/0 is undefined
    else round(j.grounded_flagged_count::numeric / j.grounded_checked_count, 4)
  end as flagged_share
from public.generation_jobs j
left join (
  select
    job_id,
    count(*) as call_count,
    sum(input_tokens) as input_tokens,
    sum(output_tokens) as output_tokens,
    sum(cache_creation_input_tokens) as cache_creation_input_tokens,
    sum(cache_read_input_tokens) as cache_read_input_tokens,
    sum(cost_estimate_usd) as cost_estimate_usd,
    sum(duration_ms) as sum_call_duration_ms
  from public.ai_calls
  where kind = 'generation'
  group by job_id
) c on c.job_id = j.id;

revoke all on table public.generation_job_report from public, anon, authenticated;
grant select on table public.generation_job_report to service_role;
```

**Rettighetene, sjekket på dev 2026-12-03 (read-only):**
- **Standardrettigheter:** objekter som `postgres` lager i `public`, gir `anon`, `authenticated` og `service_role` bare `Dxtm` (truncate, references, trigger og maintain), ikke `SELECT`. Et vanlig `create view` gir altså ingen lesetilgang til noen av dem.
- **`revoke`:** linjen fjerner `Dxtm` fra `anon` og `authenticated`, i samme mønster som `weak_points`. `from public` gjør ingenting, siden PUBLIC ikke har noen tabellrettigheter som standard, men den er ufarlig.
- **`grant select ... to service_role`:** trengs for at `service_role`, altså admin-klienten via PostgREST, skal kunne lese viewet (isolasjonstesten i §5.4, og Beslutning 5).
- **Skriptet** trenger ingen grant. Management API med `read_only: true` kjører som `supabase_read_only_user`, som er medlem av `pg_read_all_data` og har `bypassrls`.

**Kontrollert read-only mot dev**, med `null::integer` i stedet for de to nye kolonnene:
- spørringen i viewet kjører;
- tokensummene blir `bigint`;
- CHECK-uttrykkene avviser (5, null), (null, 2), (3, 4) og (−1, 0);
- (0, 0) og (5, 2) godtas.

Selve DDL-en verifiseres når migrasjonen kjøres mot dev (oppgave 1).

**Rader i `ai_calls` med `job_id = null`** (på dev i dag: 12 generation-kall der jobben er slettet) kan aldri komme med i viewet, fordi viewet joiner fra `generation_jobs`. Kostnaden deres står derfor ikke på noen jobb (§8).

**Innhold:** `failure_reason` er alltid en av de faste tekstene `REASON_*` i `features/generation/messages.ts`, aldri dokumentinnhold. Viewet har ingen tekst fra materiellet, bare uuid-er, tall og status.

### 5.2 Endringen i runneren

I `features/generation/runner.ts`:

1. **Tellingen leses fra databasen etter at verdiktene er skrevet.** Dagens summer av `total` og `flagged` i minnet teller bare radene som var pending i denne kjøringen.
   - *Hvorfor:* hvis et tidligere forsøk på samme jobb skrev verdikter for noen tabeller og så feilet (`GroundingWriteError` → `REASON_SAVE_FAILED`), fortsetter `retry_generation_job` jobben. `readPendingItems` finner da bare de resterende pending-radene, og summene i minnet blir for lave.
   - *Ny hjelpefunksjon* `countGroundedItems(ctx)`: for hver av de fire `GROUNDING_TABLES` telles jobbens rader (`generation_job_id`, `user_id`) med `verification_status = 'verified'` og `= 'unverified'`, som head-count-spørringer kjørt parallelt.
   - `checked` er verified + unverified, og `flagged` er unverified. Rader som studenten redigerte før grounding, står fortsatt som pending og telles ikke, akkurat som i dag.
2. **`markGroundingDone(ctx, counts)`** får parameteret `counts: { checked: number; flagged: number } | null`.
   - Når `counts` er satt, legges `grounded_checked_count` og `grounded_flagged_count` inn i den samme `.update()` som skriver `steps_done`. Det blir én UPDATE-setning, altså atomisk, uten ekstra rundtur.
   - Når grounding er hoppet over på grunn av språk, sendes `null`, og kolonnene skrives ikke (de forblir NULL).
3. **Ingen nullstilling ved retry:** tallene skrives bare i den UPDATE-en som legger til `grounding`. Runneren hopper over steg som står i `steps_done` (`runner.ts:656`), og `markGroundingDone` returnerer før UPDATE-en når `grounding` alt står der.
   - Derfor kjører grounding høyst én gang med vellykket markering per jobb, og tallene kan ikke bli overskrevet eller stå igjen fra et tidligere forsøk.
   - `retry_generation_job` beholder `steps_done` og trenger ingen endring, heller ikke ved en edit-conflict-retry (`edit_baseline_at`), fordi grounding ikke går gjennom `replace_material`.
4. **Loggen:** `console.info`-linjen `grounding_flagged_share` beholdes, med samme hendelsesnavn og felt, men med tallene fra databasen.

### 5.3 Skriptet

`scripts/generation-job-report.mjs`:
- **Formateringen** (rader fra viewet → en lesbar tabell) ligger i en egen, eksportert, ren funksjon `formatReport(rows)`, atskilt fra koden for fetch og miljø, slik at den kan enhetstestes uten nettverk.
  - NULL-andel vises som «–» (ikke sjekket).
  - USD vises med 6 desimaler, og varighet i sekunder.
- **Fetch-koden** ligger bak en `import.meta.url`-sjekk, slik at en import fra testen ikke kjører den. `tsconfig.json` har `allowJs: true`, så `.mjs` kan importeres fra en `.ts`-test.
- **Ingen innhold:** skriptet leser bare viewet og skriver aldri e-postadresser eller dokumentnavn. Viewet har bare uuid-er.
- **Kjøring:** `node --env-file=.env.local scripts/generation-job-report.mjs [ref]`. Node 24 har `--env-file`, så dette erstatter `set -a; . ./.env.local`.

### 5.4 Tester

- **Isolasjonstest mot dev** (`tests/isolation/`, samme mønster som `tests/isolation/generation.test.ts`: `runJob` med alle Claude-kall mocket i grensen til `lib/ai`, ingen ekte Claude):
  - (a) En jobb som fullfører grounding, får `grounded_checked_count` og `grounded_flagged_count` lik antallet verified + unverified og antallet unverified i jobbens fire tabeller.
  - (b) En jobb der grounding hoppes over på grunn av språk (dokumentets `detected_language` er ulik `output_language`), har begge kolonnene NULL.
  - (c) Gjenopptak: en jobb der noen tabeller alt er grounded og jobben feilet, gir etter retry tall som dekker alle radene, ikke bare de siste.
  - (d) CHECK-reglene: en UPDATE med admin-klienten med (5, null), (3, 4) og (−1, 0) avvises med 23514.
  - (e) Rettighetene til viewet: `anon`- og `authenticated`-klienten får 42501 på `from("generation_job_report").select()`, mens admin-klienten (`service_role`) får rader.
  - (f) Viewet viser bare kall med `kind = 'generation'` for jobben. Kall med `job_id = null` er ikke med.
- **Enhetstest av `formatReport()`** uten nettverk: eksempelrader, også en rad med NULL-andel og en rad med `failure_reason`, gir riktig og lesbar tabell uten å kaste.
- **Strukturtest** (`tests/security/`, kildeskanning):
  - skriptet har ingen hardkodede nøkler eller ref-er;
  - det leser `SUPABASE_ACCESS_TOKEN` og ref fra miljøet eller argumentet;
  - `read_only: true` står i selve fetch-kroppen;
  - prod-advarselen finnes;
  - skriptet importerer ikke `lib/supabase/admin` og bruker ikke `SUPABASE_SECRET_KEY`.

  Mønsteret for dev-sperren er `tests/e2e/guards.ts` og `tests/unit/e2e-guards.test.ts`.
- **Eksisterende tester som må oppdateres:**
  - `tests/unit/generation-runner.test.ts`: mocken for UPDATE-en av `steps_done` og de nye count-spørringene;
  - `tests/isolation/generation.test.ts` ved behov.

### 5.5 Dokumentasjon

I AD-7 i `ARCHITECTURE-SPINE.md` står i dag: «Call log … This table is the NFR-8 log and the source for caps and the per-job flagged share (FR-19).» Linjen rettes til å beskrive mekanismen presist:
- flagget andel lagres på `generation_jobs` (`grounded_checked_count` og `grounded_flagged_count`) og vises via `public.generation_job_report`;
- `ai_calls` er fortsatt kilden til kostnad, tokens og dagsgrenser.

## 6. Oppgaver

1. **Migrasjonen:** skriv den og kjør den mot dev med CLI-en (AD-13). Verifiser kolonner, CHECK-regler, `security_invoker` og rettighetene til viewet (`relacl`) empirisk.
2. **Typene:** generer `lib/supabase/database.types.ts` på nytt (`npx supabase gen types typescript --linked --schema public`). Ellers feiler `tsc` på de nye kolonnene.
3. **Runneren:** endre `runGroundingStep` og `markGroundingDone` som i §5.2, med `countGroundedItems`.
4. **Skriptet:** skriv `scripts/generation-job-report.mjs` med `formatReport()` skilt ut.
5. **Testene:** skriv testene i §5.4 og oppdater de eksisterende.
6. **Kjøring mot dev:** kjør skriptet mot dev og bekreft at det viser riktige tall for jobbene fra isolasjonstesten (en grounded jobb og en der grounding er hoppet over, med NULL-andel), og NULL for de 8 eldre jobbene. Det trengs ingen ekte Claude-generering.
7. **Arkitekturen:** oppdater AD-7 i `ARCHITECTURE-SPINE.md` (§5.5).
8. **Verifisering:** `tsc`, lint og `npm test` (som også bygger) skal være grønne. E2E trengs ikke, siden ingen UI er endret, men hele E2E-suiten kjøres likevel som regresjon.
9. **Rekkefølgen ved utrulling:** migrasjonen kjøres mot prod etter et eksplisitt ja, og før koden merges og deployes. Ny runnerkode mot prod uten kolonnene ville få `GroundingWriteError` i grounding-UPDATE-en, slik at alle jobber feilet.

## 7. Standardvalg

- NULL betyr «ikke sjekket» (hoppet over på grunn av språk, ikke planlagt, ikke nådd, eller fra før migrasjonen) og forveksles aldri med 0/0.
- Ingen nye ruter, ingen ny RPC og ikke noe nytt AD-3-unntak. Leveransen er ren databaseinfrastruktur og et frittstående driftsskript.
- Skriptet bruker dev som standard. Prod krever et eksplisitt argument, og agenten kjører det aldri mot prod uten et ja.
- `wall_duration_ms` er tiden fra jobben ble opprettet til den ble ferdig, inkludert ventetid før en manuell retry. `sum_call_duration_ms` er den rene AI-tiden.

## 8. Grenser og kjente begrensninger

- Ingen backfill av historiske jobber (A1).
- Ingen UI og ingen endring studenten ser. Kolonnene på `generation_jobs` kan likevel leses av studentens egen klient (tabellen har `select` for `authenticated` under RLS, og Realtime-meldingen for jobbraden tar dem med). Dette er tall om studentens egne jobber, ikke innhold, og ingen UI viser dem.
- Kostnad for feedback og Q&A er ikke med i oversikten (Beslutning 3).
- Generation-kall der jobben er slettet (`job_id` satt til NULL), er ikke med i noen jobb. På dev i dag gjelder det 12 rader.

## 9. Spec Change Log

- 2026-12-03: v1-utkast laget og sendt til lokal agent for korrekthetsgjennomgang før frys.
- 2026-12-03: v2 etter korrekthetsgjennomgangen (K1–K14; U1 åpen): `baseline_commit`, rettighetene sjekket mot dev, `security_invoker`, `bigint`-varighet, tellingen fra databasen (gjenopptak), NULL-betydningen, testene som isolasjonstester, typegenerering, rekkefølgen ved utrulling, miljøvariabler og konvensjonene for frontmatter og seksjoner.
- 2026-12-03: U1 avgjort (NULL når `grounded_checked_count` er 0, som i v2), og K1–K14 godkjent. v2 er godkjent og frosset (menneskelig godkjenning). Del 1–4 ligger i `<frozen-after-approval>`-blokken; `status: frozen`, `baseline_commit: 'd825a08'`. Sjekksum for blokken (ankret `awk` fra linjen som starter med `<frozen-after-approval` til linjen som starter med `</frozen-after-approval>`, `tr -d '\r' | sha256sum`): `b32036bfc8e6140250de42a804d064df2a96a7340648ae2c007d99627c36c977`.

## Implementasjonsnotater

(fylles inn under og etter implementasjonen)

## Review Triage Log

(fylles inn etter tre-reviewer-runden)

## Verifisering

(fylles inn etter utrulling til prod)
