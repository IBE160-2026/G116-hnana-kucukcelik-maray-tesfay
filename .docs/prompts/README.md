# Prompter fra Claude Code-øktene

Denne mappen inneholder promptene studenten skrev eller limte inn i Claude Code mens appen ble utviklet. De ble hentet ut maskinelt 13.12.2026, og promptene etter det uttrekket 14.12.2026, fra øktfilene (`.jsonl`) som Claude Code lagrer lokalt på utviklerens maskin. Promptene er ikke skrevet eller omformulert i etterkant. Den eneste endringen er rensingen som er beskrevet under.

## Kilde

- Alle promptene kommer fra én Claude Code-økt (`41119e42`), som ble startet i prosjektmappen og fortsatt på tvers av dager. Det finnes ingen andre lokale øktfiler for prosjektet.
- Første prompt er fra 28.10.2026 kl. 17:17. Siste er oppdraget om det siste uttrekket før innlevering, 14.12.2026 kl. 17:30. Klokkeslettene er norsk tid.
- Økten er delt i én fil per uke:

| Fil | Periode | Prompter |
|---|---|---|
| [2026-10-28-41119e42.md](2026-10-28-41119e42.md) | 28.10 | 21 |
| [2026-11-05-41119e42.md](2026-11-05-41119e42.md) | 05.11 | 15 |
| [2026-11-10-41119e42.md](2026-11-10-41119e42.md) | 10.11–15.11 | 113 |
| [2026-11-16-41119e42.md](2026-11-16-41119e42.md) | 16.11–20.11 | 65 |
| [2026-11-23-41119e42.md](2026-11-23-41119e42.md) | 23.11–27.11 | 72 |
| [2026-11-30-41119e42.md](2026-11-30-41119e42.md) | 30.11–06.12 | 92 |
| [2026-12-07-41119e42.md](2026-12-07-41119e42.md) | 07.12–13.12 | 73 |
| [2026-12-14-41119e42.md](2026-12-14-41119e42.md) | 14.12 | 9 |
| **Totalt** | | **460** |

- Hver prompt har en overskrift med dato, klokkeslett og branch, og selve teksten står i en kodeblokk.
- Branch-feltet er hentet fra øktfila. Det er `HEAD` for alle promptene, fordi økten ble startet i mappen over repoet. Det sier derfor ikke hvilken branch som var aktiv. Det står i git-historikken og i `.docs/ai-use-log.md`.

## Oppdrag planlagt i en egen samtale

Mange av promptene er «oppdrag», ofte markert med `=== OPPDRAG START ===` eller `=== SPEC START ===`. De ble planlagt i en egen planleggingssamtale i Claude-appen (Cowork) og limt inn ordrett i Claude Code. Selve planleggingssamtalen er ikke eksportert og ligger ikke her.

Prompter som øktfila registrerte som innlimt tekst, er merket «limt inn» i overskriften (344 av 460).

## Hva som er tatt med

- Bare meldinger som studenten selv skrev eller limte inn.
- Slash-kommandoer står med navn og argumenter (én i perioden: `/bmad-help`).
- Ett vedlagt bilde er ikke tatt med. Det står en merknad i teksten der bildet var.

## Hva som er filtrert bort, og hvorfor

- **Agentens svar, verktøykall og verktøyresultater**, også svar valgt i spørsmålsdialoger. Dette er ikke tekst studenten skrev.
- **Automatiske vedlegg:** `<system-reminder>`, `<ide_selection>`, `<ide_opened_file>` og lignende, utvidet skill-tekst, varsler fra bakgrunnsoppgaver og kontekstsammendrag. Verktøyet la dem til, ikke studenten.
- **Underagentenes økter.** Promptene der er skrevet av hovedagenten, ikke av studenten.
- **Teksten til refleksjonsrapporten.** Rapporten leveres separat i WISEflow og skal ikke ligge offentlig før innlevering. I promptene der rapportteksten ble limt inn, står instruksjonene til agenten uendret, men selve rapportteksten er erstattet med linjen «[Rapporttekst utelatt – refleksjonsrapporten leveres separat i WISEflow]» (23 blokker i uttrekket 13.12). I uttrekket 14.12 ble rapportteksten limt inn på flere måter, så skriptet sammenligner i tillegg med alle versjonene av rapporten. Hele avsnitt, setninger i «…» og enkeltord fra rapporten er erstattet med den samme linjen (47 steder og 18 enkeltord). Tekst som allerede står i repoet, som avsnittsnavn i README, er beholdt.
- **Rensing, fordi repoet er offentlig:**
  - nøkler, tokens, passord og verdier fra de lokale `.env`-filene, også Supabase-prosjekt-ref-ene, er erstattet med `[FJERNET: hemmelighet]`;
  - e-postadresser er erstattet med `[FJERNET: e-post]`, unntatt test- og eksempeladresser i uttrekket 13.12 (i uttrekket 14.12 fjernes alle, men det var ingen i de nye promptene);
  - lokale stier med brukernavnet er erstattet med `<hjemmemappe>`, og brukernavnet ellers med `<bruker>`.

  Rensingen tar heller for mye enn for lite. Noen få erstatninger gjelder testverdier eller beskrivelser av sekretsskannet, ikke ekte hemmeligheter.
