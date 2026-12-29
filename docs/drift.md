# Drift og feilsøking

Repoet deployer tre apper: `melosys-muninn` (chatten og wikiene), `melosys-yggdrasil` (kodesøket boten bruker) og
`melosys-jira-sok` (søket i teamets Jira-saker).

- **Appen virker ikke?** Les [det første avsnittet](#appen-virker-ikke).
- **Kjøringen er rød?** Les [om røde kjøringer](#kjøringen-er-rød).
- **Data er borte?** Ikke deploy. Les [siste avsnitt](#data-er-borte) først.

Alle i GitHub-teamet `teammelosys` kan merge og deploye her. Merge alene deployer ingenting. Repoene til muninn og
yggdrasil ligger utenfor navikt, og der er det bare `RuneLind` som kan merge. En feil i den koden må rettes der. Er du
usikker på hva du skal gjøre, er det trygt å la være. Appene er interne verktøy, og ingen saksbehandling stopper om de
er nede.

## Appen virker ikke

README har kommandoene under [Alerts](../README.md#alerts): steg 1 viser status, steg 2 viser hvorfor, og steg 3 er
tilbakerulling. Velg først hva som passer:

- **Det begynte med en deploy:** rull tilbake med steg 3. Kom feilen med en PR i dette repoet, hjelper ikke en eldre
  SHA. Revert PR-en, merge, og deploy samme SHA på nytt.
- **Det begynte uten en deploy:** følg steg 1 og 2. Ikke deploy med mindre de sier det. Spør nais-teamet hvis databasen
  eller plattformen er årsaken.
- **Wikiene virker, men chatten svarer med feilen HTTP 400 på alt etter en deploy:** kodeverktøyene eller
  Jira-verktøyene kan være årsaken. Loggen til muninn viser bare koden og statusen, ikke hva som ble avvist. Ta ut det
  siste som ble lagt til eller endret av de to: punkt 8 under [Connecting the melosys
  bot](yggdrasil.md#connecting-the-melosys-bot) for kodeverktøyene, eller [Connecting the
  bot](jira-sok.md#connecting-the-bot) for Jira. Vet du ikke hvilket det er, ta ut begge i samme PR, og legg dem tilbake
  hver for seg. Bruk SHA-en som er i prod.
- **Sjekken av svarene mot fagwikien svikter eller villeder:** ta linjen med `answerSources` ut av
  `bots/melosys/config.json`, merge, og deploy SHA-en som er i prod på nytt. Ta gjerne avsnittet om sjekken ut av
  `bots/melosys/welcome.md` i samme PR. Boten svarer som før, men svarene blir ikke sjekket, og merkene på eldre svar
  vises ikke lenger. Kolonnen «Kilder» står fortsatt ved siden av samtalene hos kollegene, og sier at svarene i samtalen
  ikke blir sjekket. Det sjekken alt har lagret, slettes først sammen med svaret, og administratorer ser fortsatt røde
  merker fra de siste 30 dagene på `/answer-checks`.
- **Bare yggdrasil er nede:** la den være nede. Chatten og wikiene virker uten, og boten har beskjed om å si at den
  ikke kan slå opp kode. Etter en deploy kan den bygge indeksen på nytt. Det kan ta halvannen time.
- **Bare Jira-søket er nede:** la det være nede. Alt annet virker uten, og boten har beskjed om å si at den ikke fikk
  slått opp i Jira.
- **Boten viser noe fra Jira som ikke skulle vært der:** slett filen med kommandoen under [Taking issues
  out](jira-sok.md#taking-issues-out). Søket slutter å svare innen ti minutter, uten deploy. Svaret som viste det, ligger
  fortsatt i samtalen. Avsnittet sier også hva du gjør med det.

En tilbakerulling bygger bildet på nytt og skanner det mot dagens liste over sårbarheter. Den kan derfor bli rød på en
SHA som var grønn sist.

## Deploy en bestemt SHA

Du trenger alle 40 tegnene i SHA-en. Er den nyere enn den i prod, les først [migreringene den har med
seg](db-setup.md#migrations-while-the-old-pod-writes). Sjekk at ingen annen deploy av samme app pågår.

**Fra GitHub:**

1. Åpne [deploy](https://github.com/navikt/melosys-muninn/actions/workflows/deploy.yml) (muninn) eller
   [deploy-yggdrasil](https://github.com/navikt/melosys-muninn/actions/workflows/deploy-yggdrasil.yml).
2. Trykk **Run workflow**. La grenen stå på `main`, lim inn SHA-en, og la `prod-gcp` stå.
   Jira-søket har ingen SHA å velge: [deploy-jira-sok](https://github.com/navikt/melosys-muninn/actions/workflows/deploy-jira-sok.yml)
   deployer det som ligger på `main`.
3. Blir kjøringen grønn, still boten et spørsmål på <https://melosys-muninn.ansatt.nav.no/chat>.

**Fra terminalen (bare muninn).** Du trenger en klone av repoet, `gh` (innlogget), `git`, `jq`, `shasum`, `kubectl`
og naisdevice. Start med en tørrkjøring fra roten av repoet:

```sh
DRY_RUN=1 scripts/deploy.sh <sha>
```

Siste linje skal slutte med `starter ikke workflowen`. Hvis ikke, stopp og les meldingen. Deploy så SHA-en:

```sh
scripts/deploy.sh <sha>
```

Stopper skriptet, eller avbryter du det, kan deployen være startet likevel. Se på lista over kjøringer på GitHub før du
prøver igjen. To deployer samtidig kan ødelegge for hverandre.

- **Bruk aldri `make deploy`.** Den tar alltid nyeste muninn `main`.
- **Ikke trykk «Re-run» på en gammel kjøring.** Den bruker dette repoet slik det var da. Start en ny kjøring.

## Kjøringen er rød

**«Deploy to nais» ble ikke kjørt.** Da er ingenting endret i prod.

1. Les den røde feillinja. Sier den at SHA-en er feil, for gammel eller ikke en commit, velger du en annen.
2. Ellers starter du en ny kjøring med samme SHA. Nettet, registeret og nedlastingen av sårbarhetslista svikter av og
   til, så vent gjerne en time først.
3. Stopper den på det samme, la prod stå som den er til teamet har funnet årsaken. Ikke fjern en sjekk, og ikke endre
   Dockerfile eller pinnen for å komme forbi den.

Er appen nede, og tilbakerullingen også stopper, kan du prøve dette:

- En PR her er merget siden siste grønne kjøring: revert den, og deploy på nytt.
- Den røde feillinja begynner med et tall og `Critical or fixable High finding(s)`: skanneren fant sikkerhetshull. Er
  alle High, kan de godtas en periode med en PR. [Accepted findings with a
  fix](runtime-image.md#accepted-findings-with-a-fix) sier hva som kreves. Critical kan ikke godtas.
- Prøv en nyere SHA fra muninn `main`. Den kan ha rettelsen som mangler.

**«Deploy to nais» er rød.** Da kan noe være endret. Se status med steg 1 og 2 i [Alerts](../README.md#alerts) før du
gjør noe mer. Den gamle muninn-poden svarer som regel fortsatt. yggdrasil kan være i gang med å bygge indeksen.

## Data er borte

1. Ikke deploy, og ikke opprett eller slett noe.
2. Skriv ned klokkeslettet, og hva som er borte.
3. Kontakt nais-teamet på Slack med en gang, og si fra til resten av teamet.

Det finnes nattlige kopier av databasen, men ingen har prøvd å hente en tilbake her. Er hele instansen slettet, si det
til nais straks. Da kan kopiene være borte også, og Google må få beskjed innen fire dager.
