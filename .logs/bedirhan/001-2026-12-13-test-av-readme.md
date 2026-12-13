\# Test av README på egen maskin – Bedirhan



\## Hva jeg gjorde

Fulgte «Kjøre lokalt uten våre nøkler» i README-en. Testen ble gjort på Mohammeds PC

(Windows, PowerShell), men i en egen mappe og med mitt eget navn i Git.

Klonet repoet, kjørte npm install og supabase start, laget .env.development.local,

startet den falske Claude-serveren og appen, registrerte en bruker, laget et kurs,

lastet opp en PDF på 3 sider og tok quizen.



\## Hva som fungerte

\- supabase start, den falske serveren og appen startet uten feil.

\- Registrering, kurs og opplasting fungerte. Alt studiemateriell ble laget.

\- Flervalgsquizen fungerte.

\- Kortsvar ga «Kunne ikke vurdere svaret ditt», som README-en sier.



\## Hva som var uklart eller feilet

\- I PowerShell ble npm blokkert («running scripts is disabled on this system»).

&#x20; Jeg måtte bruke npm.cmd og npx.cmd i stedet. Dette står ikke i README-en.

\- README-en sier ikke hvilken terminal man bør bruke på Windows.

\- Den falske serveren ga en advarsel om MODULE\_TYPELESS\_PACKAGE\_JSON (stoppet ikke noe).

\- Docker-bildene var allerede lastet ned på PC-en, så oppstarten gikk raskere enn den

&#x20; ville gjort på en ny maskin.



\## Tid brukt

Ca. 85 minutter totalt (19:50–21:13), inkludert en pause.

Oppsettet (kloning, npm install, supabase start, .env-fil og oppstart av appen) tok ca. 20 minutter.

Resten gikk til å teste appen og rydde opp.

