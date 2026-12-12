# Designretninger for AI Study Buddy (2026-12-11)

Fem skisser av hvordan landingssiden og dokumentsiden kan se ut. Bare forslag: ingen appkode er endret. Åpne `index.html` i nettleseren for å se alle retningene side om side. Hver mappe har `landing.html` og `dokument.html` (ekte HTML, temaknappen øverst til høyre bytter lyst og mørkt, `?theme=dark` i adressen gir mørkt), `style.css` og seks skjermbilder: 1280 px lyst, 1280 px mørkt og 360 px lyst for begge skjermene.

**Grunnlag:** PRD, DESIGN.md og EXPERIENCE.md fra BMad, SM-5-brukertesten (ingen av de fem la merke til verifiseringen), og Impeccable-referansene craft-floor, typeset, colorize og new-work.

## Felles for alle fem

- Samme ekte tekst: h1 «AI Study Buddy», «Logg inn» og «Registrer deg» på landingssiden, og på dokumentsiden «Ferdig! Du har 32 kort og 12 spørsmål klare.» øverst, så «Ta quiz», så Studiemateriell, og Fremdrift og «Lag på nytt» nederst. Eksempeldokument: `uke5-datamodellering.pdf`, 40 sider, IBE160.
- Statusfargene er de faste fra DESIGN.md og globals.css: grønn bare for «Verifisert», amber bare for «Ikke verifisert», alltid ikon pluss tekst. «Ikke verifisert» har grunnen («Vi fant ikke dette på side 18. Sjekk kilden før du stoler på det.») og beholder `border-l-4` i `#B45309`, som `itemCardClass`-testene krever. Ingen retning bruker rødt eller grønt i quiz-tilbakemelding.
- Kildelenken har samme tilgjengelige navn som i dag: «s. 12, åpne side 12».
- Alle skrifter finnes i `next/font/google`. Skissene henter dem fra Google Fonts bare fordi de er statiske. Ingen bilder, ingen animasjoner, ingen nye komponentbiblioteker; alt er knapper, merker, lister og radioknapper som shadcn/ui allerede har.
- **Kontroll:** alle 30 skjermbilder er tatt med Edge via Playwright etter at skriftene var lastet. Ingen side har horisontal overflyt ved 360 px (målt med `scrollWidth`). Alle tekstpar i tabellene under har minst 4,5:1 i begge temaer, og amber-kanten har minst 3:1 (grafisk element).

## 1 · Minimal+

**Idé:** dagens rolige, nøytrale utseende, men med én blå aksentfarge og en tydeligere typeskala, så viktige handlinger skiller seg ut.

- **Skrift:** Geist (som i dag).
- **Palett:** shadcn-nøytral som i dag. Primær blå `#1D4ED8` med hvit tekst i lyst tema, `#93B4FD` med nesten svart tekst i mørkt. Dempet tekst `#5C5C5C` (lys) og `#A3A3A3` (mørk).
- **Landingsside:** sentrert som i dag, men med en kort tillitstekst (kilde og sjekk), de to merkene vist som eksempel, og tre nummererte steg under en skillelinje. Fotnote om databehandling.
- **Dokumentside:** «Ferdig!»-linjen og «Kvalitetssjekk ferdig: 2 ikke verifisert.» øverst, med stor blå «Ta quiz». Under: Studiemateriell som liste med antall (14 punkter, 32 kort …) ved siden av to eksempelpunkter, så Fremdrift og «Lag på nytt» (omriss-knapp).
- **Detektor:** 3 funn. `overused-font` ×2 (Geist; bevisst, det er dagens skrift) og `side-tab` ×1 (den påkrevde `border-l-4` på «Ikke verifisert»).
- **Risiko: lav.** Bare token-verdier og rekkefølge på dokumentsiden. Kontrastvaktene i `a11y-structure.test.ts` låser `--muted-foreground` på 45,1 % / 63,9 %. Skissen bruker mørkere grå (`#5C5C5C`, cirka 36 %), men ved bygging kan vi like gjerne beholde 45,1 % (4,74:1 på hvitt) og la vakten stå urørt. Navnetestene (`Ta quiz`, `Studiemateriell`, `Lag på nytt`, `Åpne …`) treffer fordi teksten er uendret. `mobile-layout.spec` og `a11y.spec` bør gå grønt uten endring.
- **Anslag:** 4–6 timer inkludert full testkjøring.

## 2 · Kildefokus

**Idé:** gjør kilden og sjekken til det første man ser, fordi ingen av de fem testerne i SM-5 la merke til verifiseringen.

- **Skrift:** IBM Plex Sans til grensesnittet, IBM Plex Serif bare til utdrag fra kildeteksten, så «dette er fra boka di» ser annerledes ut enn appens egen tekst.
- **Palett:** nøytral sink (svart primærknapp i lyst tema, hvit i mørkt). Farge brukes nesten bare på status, så grønt og amber blir det som lyser.
- **Landingsside:** todelt topp. Til venstre h1, påstanden «Hvert kort viser hvor det kommer fra.», tekst og knapper. Til høyre et ekte eksempel: et punkt merket «Verifisert» med «Kilde: s. 12», og under det selve side 12 med setningen markert (markeringen bruker den grønne «Verifisert»-bakgrunnen, fordi den viser verifisert tekst). Under: en forklaring av «Verifisert», «Ikke verifisert» og kildelenken.
- **Dokumentside:** et bånd «Sjekket mot kilden» rett under tittelen, med «Ferdig!»-linjen, «Ta quiz», tallene «30 verifisert · 2 ikke verifisert» med ikon og en tynn fremdriftsstripe i grønt og amber, og knappen «Se de 2 som ikke er verifisert». Under: «Sjekk disse først», der punktene som ikke er verifisert står øverst med grunn og side, ved siden av Studiemateriell.
- **Detektor:** 1 funn, `side-tab` (den påkrevde `border-l-4`).
- **Risiko: middels.** Båndet trenger tall vi ikke viser på dokumentsiden i dag (antall verifisert og ikke verifisert på tvers av typene) og listen «Sjekk disse først» trenger de uverifiserte punktene hentet dit. Det er ny datahenting i serverkomponenten, men ingen ny tabell. Utdragsboksen på landingssiden er statisk tekst. Bytte av skrift påvirker ingen tester. `--muted-foreground` endres hvis vi tar sink-gråtonene (vakten må oppdateres og begrunnes), eller beholdes. `source-view.test.tsx` (10 navnetreff) er trygg hvis kildelenkens navn holdes likt. `a11y.spec` må vise at båndets tall har nok kontrast på `#F4F4F5` (4,99:1 for grønt, beregnet).
- **Anslag:** 10–14 timer, eller 6–8 timer hvis «Sjekk disse først» utsettes og båndet bare viser tallet vi allerede har («2 ikke verifisert»).

## 3 · Lesesal

**Idé:** en rolig leseside som et godt kompendium: serif til overskrifter og innhold, linjer i stedet for kort.

- **Skrift:** Source Serif 4 (overskrifter og punkttekst) og Source Sans 3 (grensesnitt), 17 px brødtekst. Kald hvit bunn og marineblått, bevisst ikke krem og ikke kursiv.
- **Palett:** bakgrunn `#FCFCFD`, tekst `#15223B`, primær `#1E3A6B`. Mørk: `#0D1320`, `#E7ECF4`, primær `#AFC6EE`.
- **Landingsside:** venstrejustert, stor serif-h1, ingress i serif, merkene som eksempel, og «Slik fungerer det» som definisjonsliste under en tykk linje.
- **Dokumentside:** én smal kolonne. «Ferdig!» og «Ta quiz» mellom en tykk og en tynn linje, så Studiemateriell som innholdsfortegnelse med prikkede linjer til antallet, punktene som linjerte avsnitt, så Fremdrift og «Lag på nytt».
- **Detektor:** 2 funn, `cramped-padding` på de linjerte punktene (ingen innrykk mot høyre kant). Bevisst, de er avsnitt og ikke kort, men det kan rettes med litt padding.
- **Risiko: lav til middels.** To nye skrifter i `layout.tsx`. Punktene mister kortrammen, men `border-l-4` beholdes, så `itemCardClass`-testene kan stå hvis klassen bare får færre andre klasser (testen må sjekkes). De prikkede linjene i Studiemateriell bryter litt klønete ved 360 px for «Spør dokumentet» (se bildet); enkelt å rette. `--muted-foreground` endres (blågrå), så vakten må oppdateres.
- **Anslag:** 8–10 timer.

## 4 · Kveldsøkt

**Idé:** laget for lesing om kvelden: mørkt tema tegnet først, en skrift laget for lesbarhet, og myke flater som ikke blender.

- **Skrift:** Atkinson Hyperlegible, 17 px brødtekst.
- **Palett:** mørk `#10121A` med flater `#181B26`, tekst `#ECEEF5`, primær lavendelblå `#B6C1FF`. Lys: `#F4F5F9`, primær `#3243B0`. Større radius (14 px), merker som piller.
- **Landingsside:** venstrejustert topp med knapper, og en flate med tre nummererte steg og databehandlingsteksten.
- **Dokumentside:** en flate «Neste steg» med «Ferdig!», sjekkresultatet og en bred «Ta quiz». Studiemateriell som store trykkflater (gode på mobil), punktene, og Fremdrift og «Lag på nytt» i egne flater.
- **Detektor:** 1 funn, `side-tab` (den påkrevde `border-l-4`).
- **Risiko: middels.** Mørkt tema som standard er en ny regel (i dag følger appen systemvalget); å bare endre paletten er lav risiko. Flere flater betyr flere `Card`, og vi må passe på at ingen havner inne i en annen (Fremdrift ligger i dag i sin egen boks, ikke inni en annen). `--muted-foreground` og `--radius` endres; vakten for muted må oppdateres. `mobile-layout.spec` ser etter overflyt, og de brede trykkflatene er trygge der.
- **Anslag:** 8–12 timer.

## 5 · Plakat

**Idé:** svart-hvitt med tykke linjer og stor tekst, som en faglig plakat, med én magenta aksent til hovedhandlingen.

- **Skrift:** Schibsted Grotesk (fra 400 til 900 i vekt).
- **Palett:** svart på hvitt, magenta primær `#A3114F` med hvit tekst. Mørk: hvit på `#0B0B0B`, primær `#FF7AB6` med svart tekst. Radius 0, rammer på 2 px.
- **Landingsside:** svært stor h1 over hele bredden, ingress, knapper, et bånd «Du ser alltid hvor det står.» med tillitstekst og merkene, og tre steg mellom tykke linjer.
- **Dokumentside:** stor «Ferdig!»-linje og stor magenta «Ta quiz» i et eget bånd, så bånd med Studiemateriell og eksempler, og bånd med Fremdrift og «Lag på nytt».
- **Detektor:** 4 funn, `cramped-padding` på båndene (innholdet ligger tett mot den tykke linjen under). Det statiske søket ser ikke all padding; skjermbildene viser luft over linjene, men funnene bør sjekkes i nettleseren.
- **Risiko: middels til høy.** Mest synlig endring: radius 0 og 2 px-rammer endrer alle shadcn-komponenter, også dialoger, ark og quiz-sidene som ikke er med her. Magenta må ikke forveksles med statusfarger (den er ikke rød, men bør testes med brukere). Den store h1-en må måles på nytt i `mobile-layout.spec`. `--muted-foreground` endres.
- **Anslag:** 8–12 timer, mer hvis quiz- og kortsidene skal tilpasses samme stil.

## Kontrast (WCAG 2.1, beregnet fra hex-verdiene)

Tekstpar trenger 4,5:1, amber-kanten 3:1. Alle rader består.

### 1-minimal-pluss

| Par | Lys | | Mørk | |
|---|---|---|---|---|
| Tekst / bakgrunn | `#0A0A0A` på `#FFFFFF` | **19.80** | `#FAFAFA` på `#0A0A0A` | **18.97** |
| Dempet tekst / bakgrunn | `#5C5C5C` på `#FFFFFF` | **6.69** | `#A3A3A3` på `#0A0A0A` | **7.85** |
| Dempet tekst / flate | `#5C5C5C` på `#F5F5F5` | **6.13** | `#A3A3A3` på `#171717` | **7.11** |
| Knappetekst / primær | `#FFFFFF` på `#1D4ED8` | **6.70** | `#0A0A0A` på `#93B4FD` | **9.60** |
| Lenke / bakgrunn | `#1D4ED8` på `#FFFFFF` | **6.70** | `#93B4FD` på `#0A0A0A` | **9.60** |
| Verifisert / merke | `#047857` på `#ECFDF5` | **5.21** | `#34D399` på `#022C22` | **7.88** |
| Ikke verifisert / merke | `#78350F` på `#FEF3C7` | **8.15** | `#FDE68A` på `#451A03` | **12.03** |
| Grunn (amber) / kort | `#78350F` på `#FFFFFF` | **9.07** | `#FDE68A` på `#0A0A0A` | **15.90** |
| Amber kant / kort (3:1) | `#B45309` på `#FFFFFF` | **5.02** | `#B45309` på `#0A0A0A` | **3.94** |

### 2-kildefokus

| Par | Lys | | Mørk | |
|---|---|---|---|---|
| Tekst / bakgrunn | `#18181B` på `#FFFFFF` | **17.72** | `#FAFAFA` på `#09090B` | **19.06** |
| Dempet tekst / bakgrunn | `#52525B` på `#FFFFFF` | **7.73** | `#A1A1AA` på `#09090B` | **7.76** |
| Dempet tekst / flate | `#52525B` på `#F4F4F5` | **7.03** | `#A1A1AA` på `#18181B` | **6.91** |
| Knappetekst / primær | `#FFFFFF` på `#18181B` | **17.72** | `#09090B` på `#FAFAFA` | **19.06** |
| Lenke / bakgrunn | `#18181B` på `#FFFFFF` | **17.72** | `#FAFAFA` på `#09090B` | **19.06** |
| Verifisert / merke | `#047857` på `#ECFDF5` | **5.21** | `#34D399` på `#022C22` | **7.88** |
| Ikke verifisert / merke | `#78350F` på `#FEF3C7` | **8.15** | `#FDE68A` på `#451A03` | **12.03** |
| Grunn (amber) / kort | `#78350F` på `#FFFFFF` | **9.07** | `#FDE68A` på `#09090B` | **15.98** |
| Amber kant / kort (3:1) | `#B45309` på `#FFFFFF` | **5.02** | `#B45309` på `#09090B` | **3.96** |
| Verifisert-tall / flate | `#047857` på `#F4F4F5` | **4.99** | `#34D399` på `#18181B` | **9.22** |
| Ikke verifisert-tall / flate | `#78350F` på `#F4F4F5` | **8.25** | `#FDE68A` på `#18181B` | **14.23** |

### 3-lesesal

| Par | Lys | | Mørk | |
|---|---|---|---|---|
| Tekst / bakgrunn | `#15223B` på `#FCFCFD` | **15.47** | `#E7ECF4` på `#0D1320` | **15.65** |
| Dempet tekst / bakgrunn | `#4B5568` på `#FCFCFD` | **7.32** | `#9EA9BC` på `#0D1320` | **7.83** |
| Dempet tekst / flate | `#4B5568` på `#F1F3F7` | **6.75** | `#9EA9BC` på `#151D2E` | **7.10** |
| Knappetekst / primær | `#FFFFFF` på `#1E3A6B` | **11.21** | `#0D1320` på `#AFC6EE` | **10.73** |
| Lenke / bakgrunn | `#1E3A6B` på `#FCFCFD` | **10.94** | `#AFC6EE` på `#0D1320` | **10.73** |
| Verifisert / merke | `#047857` på `#ECFDF5` | **5.21** | `#34D399` på `#022C22` | **7.88** |
| Ikke verifisert / merke | `#78350F` på `#FEF3C7` | **8.15** | `#FDE68A` på `#451A03` | **12.03** |
| Grunn (amber) / kort | `#78350F` på `#FCFCFD` | **8.85** | `#FDE68A` på `#0D1320` | **14.91** |
| Amber kant / kort (3:1) | `#B45309` på `#FCFCFD` | **4.90** | `#B45309` på `#0D1320` | **3.70** |

### 4-kveldsokt

| Par | Lys | | Mørk | |
|---|---|---|---|---|
| Tekst / bakgrunn | `#151823` på `#F4F5F9` | **16.24** | `#ECEEF5` på `#10121A` | **16.12** |
| Dempet tekst / bakgrunn | `#535A6B` på `#F4F5F9` | **6.34** | `#A6ACBC` på `#10121A` | **8.23** |
| Dempet tekst / flate | `#535A6B` på `#FFFFFF` | **6.90** | `#A6ACBC` på `#181B26` | **7.56** |
| Knappetekst / primær | `#FFFFFF` på `#3243B0` | **8.19** | `#10121A` på `#B6C1FF` | **10.74** |
| Lenke / bakgrunn | `#3243B0` på `#F4F5F9` | **7.51** | `#B6C1FF` på `#10121A` | **10.74** |
| Verifisert / merke | `#047857` på `#ECFDF5` | **5.21** | `#34D399` på `#022C22` | **7.88** |
| Ikke verifisert / merke | `#78350F` på `#FEF3C7` | **8.15** | `#FDE68A` på `#451A03` | **12.03** |
| Grunn (amber) / kort | `#78350F` på `#FFFFFF` | **9.07** | `#FDE68A` på `#181B26` | **13.78** |
| Amber kant / kort (3:1) | `#B45309` på `#FFFFFF` | **5.02** | `#B45309` på `#181B26` | **3.42** |

### 5-plakat

| Par | Lys | | Mørk | |
|---|---|---|---|---|
| Tekst / bakgrunn | `#000000` på `#FFFFFF` | **21.00** | `#FFFFFF` på `#0B0B0B` | **19.68** |
| Dempet tekst / bakgrunn | `#525252` på `#FFFFFF` | **7.81** | `#B3B3B3` på `#0B0B0B` | **9.39** |
| Dempet tekst / flate | `#525252` på `#F2F2F2` | **6.98** | `#B3B3B3` på `#1A1A1A` | **8.30** |
| Knappetekst / primær | `#FFFFFF` på `#A3114F` | **7.64** | `#0B0B0B` på `#FF7AB6` | **8.16** |
| Lenke / bakgrunn | `#000000` på `#FFFFFF` | **21.00** | `#FFFFFF` på `#0B0B0B` | **19.68** |
| Verifisert / merke | `#047857` på `#ECFDF5` | **5.21** | `#34D399` på `#022C22` | **7.88** |
| Ikke verifisert / merke | `#78350F` på `#FEF3C7` | **8.15** | `#FDE68A` på `#451A03` | **12.03** |
| Grunn (amber) / kort | `#78350F` på `#FFFFFF` | **9.07** | `#FDE68A` på `#0B0B0B` | **15.80** |
| Amber kant / kort (3:1) | `#B45309` på `#FFFFFF` | **5.02** | `#B45309` på `#0B0B0B` | **3.92** |


## Anbefaling

**Kildefokus (2), bygget i den nedskalerte versjonen (6–8 timer).** Det er den eneste retningen som svarer direkte på funnet fra SM-5: verifiseringen er appens viktigste løfte, og i dag ser ingen den. Landingssidens eksempel (kort, kilde, side) forklarer løftet før innlogging, og båndet øverst på dokumentsiden gjør «Ikke verifisert» til noe man ser før man trykker «Ta quiz». Paletten er nøytral, så det er få tokens å endre, og fargen går til status, der den hører hjemme.

Ta «Sjekk disse først» og tallet for verifiserte punkter som et eget steg etterpå, hvis tiden strekker til, fordi de krever ny datahenting.

Hvis målet i morgen er minst mulig risiko, er **Minimal+** et trygt valg, men den løser ikke SM-5-funnet. Lesesal, Kveldsøkt og Plakat er mer omfattende stilskifter som gir mest når hele appen (quiz, kort, sammendrag) følger etter, og det rekker vi ikke på én dag.

## Valg

**Studenten valgte Minimal+ (1)** 2026-12-11. Begrunnelse: den ligger nærmest dagens app, beholder oppsettet med studiemateriell som liste, og har lavest risiko innenfor fristen (lørdag 12.12 kl. 20). Agentens anbefaling var Kildefokus (2), fordi den svarer mest direkte på SM-5-funnet om at verifiseringen ikke ble lagt merke til.

Bygget på branchen `design-minimal-pluss`. Endringene er beskrevet i `../ux-ai-study-buddy-2026-10-19/DESIGN.md` og `EXPERIENCE.md` (endringslogg 2026-12-11).
