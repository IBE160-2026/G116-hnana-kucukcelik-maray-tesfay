\# Test av README på egen maskin – Mohammed



\## Hva jeg gjorde

Fulgte avsnittet «Kjøre lokalt uten våre nøkler» i README-en på min egen PC (Windows).

Klonet repoet, kjørte npm install og npx supabase start, laget .env.development.local,

startet den falske Claude-serveren og appen, og testet appen i nettleseren.

Lastet opp to PDF-er: én på 11 sider og én på 3 sider.



\## Hva som fungerte

\- npm install og supabase start gikk uten feil (supabase start tok noen minutter første gang).

\- Den falske serveren og appen startet, og jeg kunne registrere bruker og lage kurs.

\- Med PDF-en på 3 sider ble alt laget: sammendrag, nøkkelbegreper, flashcards, quiz og kvalitetssjekk.

\- Flervalgsquizen virket, med riktig/feil, forklaring og kildeside.

\- Repetisjon med flashcards virket.

\- «Spør dokumentet» svarte med teksten fra side 1, som README-en sier.

\- Kortsvar ga feilmeldingen «Kunne ikke vurdere svaret ditt», som README-en sier.



\## Hva som var uklart eller feilet

\- README sier API\_URL, PUBLISHABLE\_KEY og SECRET\_KEY, men supabase start viser

&#x20; «Project URL», «Publishable» og «Secret». Litt uklart hvilke verdier som skal brukes.

\- npm install ga «7 vulnerabilities (6 moderate, 1 critical)».

\- Den falske serveren ga en advarsel om MODULE\_TYPELESS\_PACKAGE\_JSON (stoppet ikke noe).

\- PDF-en på 11 sider feilet i flashcard-steget med «tidsgrense – prøv igjen».

&#x20; Meldingen sier ikke noe om at dokumentet har for mange sider.

&#x20; Dokumentet står likevel som «Klar» på kurssiden.

\- Advarslene om verifisering er på engelsk, resten av appen er på norsk.

\- Testinnholdet mangler æ, ø og å («primaernokkel», «paa», «Rekkefolgen»).

\- Appen sa at PDF-en hadde 3 sider, men jeg tror den bare har 2.



\## Tid brukt

Ca. 55 minutter (17:25–18:20), inkludert nedlasting av Docker-bilder.

