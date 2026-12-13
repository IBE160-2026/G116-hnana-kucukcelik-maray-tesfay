# Lokal kjøring uten nøkler

## 2026-12-13 kl. 13:06 — Yonatan

### Oppgave
Prøve én gang om appen kan kjøres lokalt uten våre skykontoer (Supabase i Docker og den falske Claude-serveren), bare på min maskin og uten å røre DEV eller prod. Deretter dokumentere i README bare det som faktisk virket.

### Plan
- Sjekke at Docker Desktop kjører, og lage en midlertidig, git-ignorert `.env.development.local` i stedet for å endre `.env.local`.
- Kjøre `npx supabase start`, den falske Claude-serveren og `npm run dev`.
- Kjøre en Playwright-sjekk uten skjerm med en PDF på 3 sider: registrering, opplasting, studiemateriell, quiz og «Spør dokumentet».
- Rydde opp, og sjekke at Supabase CLI fortsatt er koblet til DEV.
- Skrive README-endringen, vise diffen og vente på godkjenning før commit.

### Resultat
- Docker Desktop kjørte ikke først. Jeg stoppet, og den ble startet manuelt (Docker 29.8.2).
- `npx supabase start`: alle 26 migrasjonene gikk gjennom. Den manglende `seed.sql` ga bare meldingen `no files matched pattern: supabase/seed.sql`, ingen feil. Nøkkelnavn: `PUBLISHABLE_KEY` og `SECRET_KEY`, i tillegg til de eldre `ANON_KEY` og `SERVICE_ROLE_KEY`.
- Playwright: første forsøk feilet på grunn av testskriptet, ikke appen. Filen ble valgt før varselet om databehandling hadde lukket seg. Andre forsøk gikk gjennom på 36 s:
  - «Ferdig! Du har 5 kort og 5 spørsmål klare. 15 ikke verifisert.»;
  - et flervalgsspørsmål ble besvart;
  - «Spør dokumentet» ga et svar merket «Verifisert».
- Tre skjermbilder ligger i scratchpad-mappen, utenfor repoet.
- Opprydding:
  - appen og den falske serveren er stoppet;
  - `npx supabase stop --no-backup` er kjørt;
  - `.env.development.local` og test-PDF-en er slettet;
  - `git status` var ren;
  - Supabase CLI er fortsatt koblet til DEV.
- Tester uten kontoer, prøvd i en kopi av repoet uten `.env`-filer:
  - `tests/unit` og `tests/security` går gjennom, unntatt `client-bundle`, som trenger et bygg;
  - `tests/auth`, `tests/proxy` og `tests/isolation` trenger Supabase-URL og nøkler;
  - `tsc` og lint går gjennom.
- README er oppdatert, med fire justeringer etter gjennomgang:
  - to måter å kjøre på under «Krav»;
  - tabellen «Programmer du trenger»;
  - seksjonen «Kjøre lokalt uten våre nøkler», med «Med ekte KI» merket som ikke prøvd;
  - et avsnitt under «Tester».
- Oppføring i `.docs/ai-use-log.md`. Commit `9d6a732` på branchen `docs-lokal-kjoring`, som merges med `--no-ff` til `main` og pushes til origin og gruppe.

### Åpne punkter
- Kombinasjonen lokal Supabase og ekte Anthropic-nøkkel er ikke prøvd, og heller ikke dokumenter over 10 sider med den falske serveren. Begge deler står i README.
