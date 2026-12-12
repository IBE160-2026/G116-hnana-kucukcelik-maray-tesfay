# SM-5: Brukertest med medstudenter

**Lenke sendt:** 2026-12-07 · **Svar mottatt:** 2026-12-11
**Gjennomført av:** studenten (Yonatan). Claude (Cowork) hjalp med å formulere testmeldingen og med å sortere svarene. Claude har ikke skrevet noen av svarene.
**Krav (PRD, SM-5):** minst 4 av 5 medstudenter sier at de ville brukt appen til eksamensforberedelse.

## Metode
- Fem testere fikk lenken til prod (https://aistudybuddy-plum.vercel.app/) og en kort oppgave, og svarte skriftlig.
- Testerne er anonymisert. Bare utdanningsnivået er oppgitt.
- Testen gjaldt versjonen før poleringsrunde 3 (2026-12-10). Kurs- og filnavn hadde da ennå ikke fast understrek.

**Begrensninger**
- Lite utvalg (n = 5).
- Testerne kjenner utvikleren, så de kan ha svart pent.
- Ingen strukturert observasjon av hva testerne gjorde, og ingen måling av hvilke oppgaver de fullførte.
- Én tester går på videregående og er utenfor PRD-ens målgruppe (studenter på høyskole og universitet).

## Resultat

| Tester | Nivå | Ville brukt appen til eksamen? |
|---|---|---|
| 1 | Bachelor, høyskole | Ja |
| 2 | Videregående | Ja |
| 3 | Bachelor, høyskole | Ja, hvis den er gratis |
| 4 | Master, universitet | Nei |
| 5 | Bachelor, høyskole | Ja |

**4 av 5 ja, hvorav én betinget av at appen er gratis. Innenfor målgruppen: 3 av 4. Målet i SM-5 er nådd, med disse forbeholdene.**

## Hovedpoeng per tester (omskrevet og forkortet)
- **Tester 1:** Ja. Lett å bruke, og den fungerte bra. Usikker på hva appen ville kostet. Lyd eller podkast av stoffet ville vært et pluss, men ikke nødvendig. Skrev «Alt virket feil», men i samme svar at hen ikke mistet tilliten. Trolig en skrivefeil for «Alt virket»; ikke avklart.
- **Tester 2:** Ja. At appen er gratis betyr mye for en elev uten mye penger. Fint å kunne øve på flere måter (quiz, sammendrag, spørre dokumentet) i stedet for bare å lese i boka. Genereringen gikk raskt. Savnet ingenting.
- **Tester 3:** Ja, hvis den er gratis; koster den penger, finnes det bedre alternativer. Har det nødvendige (flashcards og quiz) og fungerte uten feil, men er «litt rotete til tider» og litt enkel. Positivt overrasket over «Spør dokumentet» og vil ha flere slike funksjoner.
- **Tester 4:** Nei. For enkel. Ville heller brukt Claude eller NotebookLM. Designet er «basic», og mange av funksjonene ligner hverandre. Opplevde ingen feil.
- **Tester 5:** Ja. Ingen feil. Enkelt å laste opp dokumenter, ta quiz og lese sammendrag, og lett å finne fram. Liker at appen bare har de vanligste funksjonene, i stedet for veldig mange som ikke blir brukt.

## Temaer
- **Brukervennlighet:** alle fem syntes appen var lett å bruke, og ingen rapporterte feil.
- **Pris:** tre av fem tok opp kostnad uten å bli spurt.
- **«Enkel»:** en svakhet for tester 3 og 4, en styrke for tester 2 og 5.
- **Alternativer:** Claude og NotebookLM (tester 4).
- **Ønsker:** lyd eller podkast (tester 1) og flere funksjoner som «Spør dokumentet» (tester 3). Lydoppsummeringer er bevisst holdt utenfor v1 i PRD-en.
- **Design:** «basic» og «litt rotete til tider». Det stemmer med Impeccable-vurderingen (`design-audit-impeccable.md`) og med at DESIGN.md bevisst bruker standard shadcn.
- **Ingen nevnte kildehenvisningene eller «Verifisert»-merkene**, som briefen beskriver som det som skiller appen fra andre verktøy.

## Oppfølging
Ingen feil ble rapportert, så ingenting endres før fristen 2026-12-15. Funnene drøftes i refleksjonsrapporten.
