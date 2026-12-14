\# Test av README på egen maskin – Karim



\## Hva jeg gjorde

Fulgte «Kjøre lokalt uten våre nøkler» i README-en på min egen PC (Windows, PowerShell).

Klonet repoet, laget min egen branch (test/karim-readme), kjørte npm install og

supabase start, laget .env.development.local, startet den falske Claude-serveren

og appen i hver sin terminal, registrerte en bruker, laget et kurs, lastet opp en PDF,

tok quizen og testet «Spør dokumentet».



\## Hva som fungerte

\- Docker, Supabase, den falske serveren og appen startet til slutt.

\- Registrering, kurs og opplasting av PDF fungerte.

\- Til slutt ble studiemateriellet laget, og flervalgsquizen fungerte.

\- Kortsvar ga «Kunne ikke vurdere svaret ditt», som README-en sier.

\- «Spør dokumentet» svarte med teksten fra side 1, merket «Verifisert», som README-en sier.



\## Hva som var uklart eller feilet

\- Første gang feilet genereringen av studiemateriell, og appen sa at det ikke kunne lages.

&#x20; Jeg fant ikke sikkert ut hvorfor. Mulige årsaker er at den falske serveren ikke kjørte

&#x20; akkurat da, eller at .env-filen ikke var riktig da appen startet.

\- README-en sier at man trenger to terminaler samtidig (falsk server og appen),

&#x20; men det er lett å overse. Det burde stått tydeligere.

\- Jeg logget inn med feil bruker i appen underveis og måtte registrere meg på nytt.

&#x20; Det var ikke et problem i seg selv, siden databasen bare er lokal.

\- npm install endret package-lock.json, så den må man passe på å ikke committe.



\## Tid brukt

Testen ble gjort over flere økter fra kvelden 13.12 til natt til 14.12, med pauser.

Mest tid gikk til å finne ut hvorfor genereringen feilet.

