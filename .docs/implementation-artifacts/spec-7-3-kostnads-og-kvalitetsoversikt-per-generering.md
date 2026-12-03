---
spec: spec-7-3-kostnads-og-kvalitetsoversikt-per-generering
stories: ["7.3 Kostnads- og kvalitetsoversikt per generering"]
epic: 7
status: done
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
- Bruk: `node scripts/generation-job-report.mjs [prod | project-ref]`.
- Uten argument brukes `SUPABASE_DEV_PROJECT_REF`. Mangler den også, stopper skriptet med en feilmelding.
- Et eksplisitt argument overstyrer, for eksempel det bokstavelige argumentet `prod`, som skriptet selv slår opp som `SUPABASE_PROD_PROJECT_REF` (fra `.env.prod.local`, lest med `--env-file`).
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
- **Kjøring:** `node --env-file=.env.local scripts/generation-job-report.mjs [prod | ref]` (`prod` krever i tillegg `--env-file=.env.prod.local`). Node 24 har `--env-file`, så dette erstatter `set -a; . ./.env.local`.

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
9. **Rekkefølgen ved utrulling:** migrasjonen kjøres mot prod etter et eksplisitt ja, og før koden merges og deployes. Ny runnerkode mot prod uten kolonnene ville få `GroundingWriteError` i grounding-UPDATE-en: hver jobb med grounding som ikke er språk-gatet, feiler da i grounding med `REASON_SAVE_FAILED`, etter at Claude-kallene er betalt, og hver retry feiler likt til migrasjonen er kjørt. Språk-gatede jobber går gjennom. En jobb som feilet slik og fortsatt har en retry igjen (grensen er 3), reddes med en retry etter migrasjonen (bare grounding kjøres på nytt); uten retry igjen må studenten lage en ny jobb, og Claude-kallene betales på nytt. Rett før merge kjøres en read-only sjekk av at kolonnene finnes i prod, etter et eksplisitt ja (H2). Rekkefølgen står også i migrasjonens topptekst.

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
- 2026-12-03: H1 (menneskelig beslutning etter review-runde 1). Eksempelet i beslutning 4 er rettet fra `"$SUPABASE_PROD_PROJECT_REF"` til det bokstavelige argumentet `prod`, og brukslinjen viser `[prod | project-ref]`. Grunnen: eksempelet var selve feilen reviewerne fant (E1/B2). Skallet ekspanderer variabelen før node starter, og `--env-file` fyller bare `process.env` inne i node, så uten eksport ble argumentet `""`, og skriptet leste dev i stillhet. Betydningen av beslutning 4 er uendret: dev som standard, eksplisitt argument for prod, alltid `read_only: true` og PROD-advarsel. Ny sjekksum for blokken (samme metode): `423057751536bc03f06c30ac3f283333bd00309619c3de625d8a3972598ec7a7`.
- 2026-12-03: Story 7.3 lukket. Migrasjonen kjørt mot prod før koden, H2-sjekken i prod er grønn, og merge `6cfcc32` til `main` med grønn Vercel-utrulling. Studenten verifiserte i prod med rapportskriptet (se Verifisering). `status: done`, og sjekksummen er uendret (`423057751536…`).

## Implementasjonsnotater

### Implementasjon (2026-12-03, oppgave 1–8)

**Filer:**
- **Migrasjonen:** `supabase/migrations/20261203120000_generation_job_quality.sql`, som i §5.1. Den er kjørt mot dev med `supabase db push` (`--dry-run` først, og CLI-en er koblet til dev). Verifisert på dev:
  - 2 kolonner (`integer`, nullbare) og 4 CHECK-regler;
  - viewet har `security_invoker=true`;
  - `relacl` er `{postgres=arwdDxtm, service_role=rDxtm}`: `anon` og `authenticated` har ingen `SELECT`, `service_role` har det;
  - `wall_duration_ms` er `bigint`.
- **Typene:** `lib/supabase/database.types.ts` er generert på nytt. Diffen har bare tillegg: kolonnene, viewet og relasjonene generatoren lager for views.
- **Runneren:** `features/generation/runner.ts`.
  - `countGroundedItems(ctx)` teller verified og unverified med head-counts per tabell etter skrivingen.
  - `markGroundingDone(ctx, counts)` skriver tallene i samme `.update()` som `steps_done`. Ved språk-gating sendes `null`.
  - Loggen `grounding_flagged_share` har samme felt, men tallene kommer fra databasen.
- **Skriptet:** `scripts/generation-job-report.mjs`.
  - Rene funksjoner: `formatReport`, `resolveTarget`, `fetchReport` (med `fetch` injisert) og `REPORT_QUERY`.
  - `main()` kjører bare når filen startes direkte.
  - Kjøres med `node --env-file=.env.local scripts/generation-job-report.mjs [ref]` (etter patch-runden: `[prod | ref]`, se Review Triage Log).
- **Testene:**
  - `tests/isolation/generation-report.test.ts` (7, mot dev, Claude mocket): (a)–(f) fra §5.4 (8 etter patch-runden, se Review Triage Log);
  - `tests/unit/generation-job-report.test.ts` (9; 17 etter patch-runden);
  - `tests/security/generation-report-structure.test.ts` (8; 10 etter patch-runden);
  - `tests/unit/generation-runner.test.ts`: mocken holder nå `verification_status` per rad, slik at head-countene ser skrivingen. Det er lagt til `gradedBefore` og `countError`, og testene for UPDATE-en av `steps_done`, språk-gating, 0 av 0 og gjenopptak (K5) er oppdatert. Én test er ny: count-feil gir `REASON_SAVE_FAILED` (3 til i patch-runden).
- **Arkitekturen:** AD-7 og raden i Capability Map i `ARCHITECTURE-SPINE.md`.

**Kontroll av at testene faktisk fanger feilen (K5):** jeg erstattet tellingen fra databasen midlertidig med summer i minnet. Da feilet enhetstesten for gjenopptak og isolasjonstest (c), som ventet på 31/15 og fikk det som ble regradert. Med koden på plass igjen består de.

**Ekte kjøring mot dev (oppgave 6), med ekte Claude (Haiku 5.5):** et midlertidig testoppsett utenfor git, med en norsk tekst om datamodellering (`.txt`, `detail_level` kort). Brukeren ble beholdt mens skriptet kjørte, og slettet etterpå.
- **Norsk jobb:** completed, 4 kall, 8036/5392 tokens og 0,003500 USD. Jobbraden har 38 sjekket og 1 flagget. Direkte telling av radene gir det samme (38 av 38 elementer sjekket, 1 uverifisert). Skriptet viste `38  1  2.6 %`.
- **Engelsk jobb på det norske dokumentet (skulle vært språk-gated):** feilet med `invalid_output` i sammendragssteget i alle 3 forsøkene (1 kall hver, 0,000614–0,000947 USD), så den nådde aldri grounding.
  - Skriptet viste dem riktig: «–» for kvalitet og `error: Vi fikk et ugyldig svar fra KI-tjenesten. Prøv igjen.`
  - Story 7.3 har ikke endret `lib/ai` eller genereringsstegene, så dette er eksisterende oppførsel. Årsaken er ikke språket; se det uventede funnet nedenfor.
  - Språk-gating (NULL) er bekreftet i isolasjonstest (b) med mocket Claude.
- **Opprydding:** demo-brukeren og filen i Storage er slettet, de midlertidige testfilene er fjernet, og det er 0 testbrukere igjen.

**Uventet funn (ikke del av 7.3):** med ekte Claude ga engelsk Output Language på et norsk dokument `invalid_output` i sammendragssteget 3 av 3 ganger. En egen diagnose (2026-12-03, utenfor story-branchen) fant årsaken: flere overskrifter på samme side, ikke språk. `.txt` deles i segmenter på 3000 tegn, så hele dokumentet ble én side. Claude laget én seksjon per overskrift, alle på side 1–1, og regelen om ingen overlapp i `validateSummaries` (`lib/ai/summaries.ts:99-100`) avviste hele svaret. I kontrollkjøringen feilet 3 av 4 forsøk på samme dokument, både på engelsk og norsk. Se deferred-work: oppføringen «The summaries step fails with `invalid_output` when Claude puts several Sections on the same page» (source_spec spec-7-3). Ingen fiks i 7.3; anbefalt som egen liten bugfix-story etterpå.

**Verifisering etter oppgave 1–8:**
- `tsc` og lint er rene.
- `npm test` (med bygg): 2122 av 2124 grønne.
  - De to feilene var tidsavbrudd mot dev under parallell last: `quiz-history.test.ts` (abort-timeouten på 3000 ms, samme flak som i 7.2) og `short-answer.test.ts` (testgrensen på 30 s).
  - Begge filene er grønne når de kjøres alene (35 av 35), og ingen av dem er endret i denne storyen.
- 0 testbrukere igjen på dev.
- Sjekksummen var uendret (`b32036bf…`) til H1 i review-runden; se Spec Change Log.
- E2E som regresjon (chromium, firefox og webkit; kjernesløyfen går gjennom generering og grounding med falsk Claude mot dev): 25 grønne og 2 hoppet over med vilje. 0 testbrukere igjen etterpå.

## Review Triage Log

**Runde 1 (2026-12-03):** Blind Hunter (B1–B8, bare diffen), Edge Case Hunter (E1–E11, repo, read-only) og Verification Gap (V1–V12, spec mot kode og tester). Risikoer: A tellinger og NULL, B viewets sikkerhet, C skriptets sikkerhet, D testdekning og utrullingsrekkefølge. Ingen high-funn. Ingen funn rokker ved beslutning 1–5 eller U1. Konklusjon per risiko: A og B holder; C har én ekte feil (E1); D har hull i testene og en manuell utrullingsrekkefølge med stor konsekvens.

| ID | Alv. | Funn | Triage |
|---|---|---|---|
| E1 = B2 | medium | Dokumentert prod-kommando (`"$SUPABASE_PROD_PROJECT_REF"`) blir `""` i skallet, og `args[0] \|\| devRef` leser da dev i stillhet | **Patch:** gitt-men-tomt eller ugyldig argument stopper skriptet; nytt argument `prod` slås opp i `process.env` inne i node; ny brukslinje og enhetstest. Eksempelteksten i beslutning 4 (frosset) → **H1** |
| E2 = V5 | medium | Kode før migrasjon: hver ikke-gatet jobb feiler i grounding etter at Claude-kallene er betalt; retry treffer samme feil | **Patch (dok):** rekkefølgen i migrasjonens topptekst og i commit-teksten, riktig konsekvensbeskrivelse i oppgave 9. Read-only sjekk av at kolonnene finnes i prod før merge → **H2** |
| B1 = V1 | medium | Isolasjonstest (c) skiller ikke telling fra DB fra «grad alt på nytt», og avhenger av at retry gjenopptar | **Patch:** seed dommer grounderen ikke ville gitt, og sjekk kallantall og uendrede `summary_points`-id-er etter retry |
| V2 | medium | 0/0 → NULL-andel (U1) er ikke testet i databasen | **Patch:** isolasjonstest setter 0/0, leser viewet og forventer `null`, og setter tilbake |
| V3 | medium | Strukturtesten for grants skiller mellom store og små bokstaver og ser bare på én migrasjon | **Patch:** `/i`, alle `to`-lister med anon/authenticated/public, alle migrasjoner, revoke etter create |
| V4 | medium | Viewets rettigheter er ikke sjekket i prod | **Utrullingssjekkliste:** read-only `relacl`/`security_invoker`-sjekk i prod etter migrasjonen, bare etter et uttrykkelig ja; føres under Verifisering |
| B6 = E5 | low | Svar som ikke er en liste, ikke er JSON, eller HTTP 400 gir uklare feil | **Patch:** `Array.isArray`-sjekk med norsk feilmelding; vis API-ets `message` (Postgres-feiltekst, aldri rader) |
| E3 | low | `count ?? 0` lagrer 0/0 i stillhet hvis tellingen mangler | **Patch:** `null` gir `GroundingWriteError` |
| E4 | low | Bunnteksten sier «–» betyr ikke sjekket, men 0/0 viser også «–» | **Patch:** ny bunntekst |
| V6 | low | Notatene sier 11 enhetstester for skriptet; filen har 9 (11 etter patch) | **Patch:** rett tallet; kjør de to flaky filene på nytt og noter det |
| V7 | low | Varighetene sjekkes bare som ≥ 0 | **Patch:** sjekk mot `finished_at − created_at` og summen av `duration_ms` |
| V8 | low | Ingen test for «grounding ikke planlagt» eller for at en ny kjøring ikke overskriver tellingene | **Patch:** to enhetstester |
| V9 | low | `main()` kjøres aldri i tester | **Patch:** eksporter `main(argv, env, fetchImpl, log)` og test PROD-varselet, rekkefølgen og manglende token |
| E11 | low | Isolasjonstestene (d)–(f) avhenger av (a)/(b) | **Godtatt:** samme mønster som de andre isolasjonsfilene; filen kjøres alltid samlet |
| B4 | low | En forbigående lesefeil i tellingen feiler en ferdig gradert jobb | **H3** (design i v2 §5.2) |
| E8 | low, plausibel | `main()` kjører ikke via symlink eller annen bokstavstørrelse i stien | **Patch:** sammenlign `realpathSync` uten hensyn til store/små bokstaver på win32 |
| B3 | low | Read-only-rollen uten BYPASSRLS ville gi 0 rader | **Avvist:** bekreftet i fakta-fasen at rollen har bypassrls; den ekte kjøringen viste 38/1 gjennom skriptet |
| B5 | low | Tellinger kan bli utdaterte hvis et slag genereres på nytt etter grounding | **Avvist:** ingen slik vei; retry beholder `steps_done`, og Edge Case Hunter bekreftet at grounding hoppes over |
| E6 | nit | Andelen avrundes to ganger (view og skript) | **Patch:** skriptet regner andelen fra de to tellingene |
| V10 | nit | AD-7 sier «bare `service_role`» | **Patch:** nevn Management API-ets read-only-rolle |
| E10 | nit | Gamle jobber som prøves på nytt etter deploy får tellinger | **Patch (dok):** presiser A1-teksten i migrasjonens topptekst (A1 selv endres ikke) |
| B7, B8, E7, E9, V11, V12 | nit | Ventetid i varighet ved retry; grep-baserte strukturtester; logglinjen gir 0 for 0/0; død jobb står som running; typefilen utenfor diffen; smalt kappløp mellom telling og UPDATE | **Godtatt** som dokumentert oppførsel; ingen endring |

**Til menneskelig beslutning:**
- **H1:** Eksempelet i beslutning 4 (`"$SUPABASE_PROD_PROJECT_REF"`) er selve feilen i E1. Anbefaling: endre eksempelteksten til `prod` (betydningen av beslutning 4 er uendret), med ny Spec Change Log-linje og ny sjekksum.
- **H2:** Vern mot feil utrullingsrekkefølge. Anbefaling: dokumentasjon pluss en read-only sjekk av at `generation_jobs.grounded_checked_count` finnes i prod rett før merge (etter ditt ja). Ingen kodefallback.
- **H3:** Skal en lesefeil i tellingen feile jobben (dagens v2-design), eller logges og lagre NULL? Anbefaling: behold v2. Feilen er sjelden, og retry kjører bare grounding på nytt.

**Menneskelige beslutninger (2026-12-03):**
- **H1: rett eksempelet.** Gjort i beslutning 4 (frosset blokk), med ny Spec Change Log-linje og ny sjekksum `423057751536bc03f06c30ac3f283333bd00309619c3de625d8a3972598ec7a7`.
- **H2: dokumenter rekkefølgen, og kjør en read-only sjekk av kolonnene i prod rett før merge, bare etter et eksplisitt ja.** Ingen kodefallback. Dokumentert i migrasjonens topptekst (ROLLOUT) og i oppgave 9; strukturtesten krever teksten. Sjekken mot prod er ikke kjørt.
- **H3: behold v2.** En feil i `countGroundedItems` etter at dommene er skrevet, feiler fortsatt hele jobben. Ingen kodeendring for H3.

**Patch-runde (2026-12-03):**
- **Skriptet (E1/B2, B6/E5, V9, E8, E4, E6):**
  - `resolveTarget`: ingen argumenter gir dev; `prod` slås opp som `SUPABASE_PROD_PROJECT_REF` inne i node; et gitt, men tomt argument, et ekstra argument, en manglende variabel eller en ugyldig ref stopper skriptet. Ingenting faller tilbake til dev i stillhet.
  - `fetchReport`: et svar som ikke er JSON eller ikke er en liste, stopper med en norsk melding; ved HTTP-feil vises også API-ets `message` (Postgres-feilteksten, kortet til 300 tegn, aldri rader).
  - `main(argv, env, fetchImpl, log)` er eksportert og testet; `isEntryPoint` sammenligner `realpathSync` av begge stier, uten hensyn til store og små bokstaver på win32.
  - Andelen regnes i skriptet fra de to tellingene og avrundes én gang; bunnteksten forklarer at «–» i andelen også kan bety 0 av 0.
- **Runneren (E3):** en head count som verken gir tall eller feil, gir `GroundingWriteError("count_missing")` i stedet for 0. Det følger H3: tellingen feiler jobben heller enn å lagre et feil tall. Ingen annen runnerendring.
- **Testene:**
  - Isolasjon (c) (B1/V1): seeder dommer grounderen ikke ville gitt (alle 12 punkter verified), og krever 31/9 i både radene og jobbraden, 4 `generation`-kall før og etter retry, og de samme `summary_points`-id-ene.
  - Isolasjon (d) (V2): ny test der 0/0 gir NULL-andel i viewet; jobbraden settes tilbake etterpå.
  - Isolasjon (e) (V7): `wall_duration_ms` mot `finished_at − created_at` (±1 ms), og `sum_call_duration_ms` mot summen av kallenes `duration_ms`.
  - Struktur (V3, V9, H2): grant-sjekken leser alle migrasjoner, uten hensyn til store og små bokstaver, med alle `to`-lister som nevner anon, authenticated eller public, og `on all tables in schema public` fra og med denne migrasjonen; revoke etter create; brukslinjen med `prod`; ingen ref i en supabase-vert; ROLLOUT-teksten.
  - Enhet: runneren +3 (manglende telling, grounding ikke planlagt, ny kjøring etter grounding; V8, E3); skriptet fra 9 til 17 tester.
- **Mutasjonssjekker (deretter tilbakestilt, filene byte-like):**
  - tomt argument faller tilbake til dev → 2 enhetstester feiler;
  - manglende telling lagres som 0 → 1 runnertest feiler;
  - alle `pending`-filtre i grounding fjernet (lesing og skriving) → isolasjon (c) feiler.
- **Dokumentasjon:** ROLLOUT i migrasjonen (H2/E2/V5); oppgave 9 med riktig konsekvens; testtallet i notatene rettet (V6); A1-presiseringen i migrasjonens topptekst (E10); AD-7 nevner read-only-rollen og `prod`-argumentet (V10).
- **E2 (plausibel del):** PostgREST-skjemaet lastes på nytt av Supabase sin DDL-hendelsestrigger (`pgrst_ddl_watch` på `ddl_command_end`, aktiv; bekreftet read-only på dev), så ingen `notify pgrst` er lagt til. Read-only-sjekken før merge (H2) bekrefter kolonnene, og den første prod-jobben etter deploy vises under Verifisering.

**Pass 2 (2026-12-03, én read-only oppfølgingsreviewer):** ingen high- eller medium-funn. Alle patch-funnene over er FIXED; V6 var PARTIAL (se P2 og P4). Sjekksummen for den frosne blokken er `423057751536…`, og den eneste endringen i blokken er de to linjene i beslutning 4 (H1). Migrasjonens SQL er byte-lik runde 1; bare toppteksten er endret.
- **P1 (low), patchet:** ROLLOUT og oppgave 9 sier nå at en retry bare redder jobben hvis den har en retry igjen (grensen er 3); ellers må studenten lage en ny jobb.
- **P2 (low), patchet:** testtallene i notatene viser nå tallene etter patch-runden.
- **P3 (nit), patchet:** 0/0-testen heter (d2), og filens topptekst er oppdatert.
- **P4 (nit), patchet:** E10-raden peker på migrasjonens topptekst. V6-omkjøringen noteres sammen med den fulle kjøringen.
- **P5 (nit), patchet:** grant-sjekken krever at minst én grant på viewet ble lest, så den kan ikke bestå uten å ha sjekket noe.
- **P6 (nit), patchet:** `prod` med en prod-ref lik dev-ref-en stopper skriptet (feilkonfigurert miljø), i stedet for å vises som dev uten PROD-advarsel.
- **P7 (nit), godtatt:** hvis `isEntryPoint` feiler i et uventet oppsett, avslutter skriptet uten utskrift, men det leser aldri feil prosjekt.
- **P8 (nit), patchet:** enhetstest for 300-tegnsgrensen på API-meldingen.
- **Etter Pass 2:** de berørte enhets- og strukturtestene er grønne (105/105), og `tsc` og lint er rene.

## Verifisering

### Automatiske tester og utrulling

- Resultatene etter patch-runden og Pass 2 (se Review Triage Log):
  - `tsc` og lint er rene;
  - `npm test` (med bygg) 2139 av 2139 grønne i den samlede kjøringen, også de to filene som tidligere var flaky (V6). Den første samlede kjøringen traff rate-grensen for registrering i Supabase etter de målrettede kjøringene; 6 testbrukere ble slettet fra dev, og omkjøringen 25 minutter senere var helt grønn;
  - 0 testbrukere igjen på dev.
- Secrets-scan før commit `2464bd3`: 0 treff mot de faktiske verdiene i `.env.local` og `.env.prod.local`. Ett mønstertreff var et falskt miljøobjekt i enhetstesten (dummy-refer og `"secret-token"`).
- Utrulling, i rekkefølgen fra oppgave 9 og H2:
  1. Migrasjonen `20261203120000_generation_job_quality.sql` kjørt mot prod 2026-12-03 (dry-run først: bare denne ene). Prod har 26 migrasjoner og 0 avvik mellom lokal og remote. CLI-en er koblet tilbake til dev.
  2. Read-only-sjekk i prod (H2, bare katalogdata): begge kolonnene finnes (`integer`, nullbare), alle 4 CHECK-regler finnes, viewet har `security_invoker=true`, og `relacl` er `{postgres=arwdDxtm, service_role=rDxtm}`. `anon` og `authenticated` har ingen tilgang. Samme som på dev.
  3. Merge `6cfcc32` (`--no-ff`) til `main` og push etter sjekken; Vercel success.

### Prod, rapportskriptet (2026-12-03, kjørt read-only etter studentens eksplisitte ja)

Kommando: `node --env-file=.env.local --env-file=.env.prod.local scripts/generation-job-report.mjs prod`, exit 0.

- Første linjer: `Prosjekt: ffcmvonqpigriblgbdnd` (uten «(dev)») og `Spør PROD — read-only`. Riktig prosjekt og PROD-advarselen vises.
- Tabellen har 18 jobber, opprettet 2026-11-12 til 2026-12-01, alle `completed`, med 1, 4 eller 5 kall, tokens, USD, varighet og forsøk per jobb.
- Totallinjen: `18 jobber (0 med kvalitetssjekk lagret). Sum: 186567 input-tokens, 106630 output-tokens, 0.071977 USD.`
- Alle 18 jobbene er fra før migrasjonen og viser riktig «–» under Sjekket, Flagget og Andel uverifisert (NULL-semantikken fra beslutning 1 og A1, ingen backfill).

**Vurdering (studenten, 2026-12-03):** Story 7.3 er verifisert i prod: riktig prosjekt, PROD-advarselen vises, og NULL-semantikken er riktig for alle 18 jobbene fra før migrasjonen. En ekte jobb etter deploy med tall trengs ikke for å lukke: strukturen er bekreftet i prod (H2-sjekken), og tellingene er dekket av isolasjonstestene (a)–(d2) og den ekte kjøringen mot dev (38 sjekket, 1 flagget).
