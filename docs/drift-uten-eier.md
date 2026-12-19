# Drift når eieren er borte

For deg i `teammelosys` som må deploye, rulle tilbake eller hente tilbake data,
og ikke har gjort det før. Repoet deployer to apper til `prod-gcp`:

| App | Hva den er | Arbeidsflyt | Er den nede |
|---|---|---|---|
| `melosys-muninn` | Chatten og wikiene på <https://melosys-muninn.ansatt.nav.no> | [deploy](https://github.com/navikt/melosys-muninn/actions/workflows/deploy.yml) | Ingen får brukt chat eller wikier |
| `melosys-yggdrasil` | Kodesøket boten bruker | [deploy-yggdrasil](https://github.com/navikt/melosys-muninn/actions/workflows/deploy-yggdrasil.yml) | Chat og wikier virker, men boten kan ikke slå opp kode |

Alle i GitHub-teamet `teammelosys` kan starte begge. Ingenting deployes av seg
selv: heller ikke når en PR merges.

## Deploy fra GitHub

1. Finn SHA-en du vil ha ut. Den må være på 40 tegn. Nyeste muninn står på
   [muninn main](https://github.com/RuneLind/muninn/commits/main) og nyeste
   yggdrasil på [yggdrasil main](https://github.com/RuneLind/yggdrasil/commits/main).
   Skal du tilbake til noe som virket, se [Rull tilbake](#rull-tilbake).
2. Sjekk at ingen annen kjøring av samme arbeidsflyt pågår. To samtidige
   deployer kappes om å bli den siste.
3. Åpne arbeidsflyten (lenkene over) og trykk **Run workflow**.
4. La grenen stå på `main`, lim inn SHA-en, la `prod-gcp` stå, og trykk **Run workflow**.
5. Vent. muninn tar som regel 5–7 minutter. yggdrasil brukte 4–30 minutter i
   desember 2026. Må den bygge hele indeksen på nytt, kan den bruke opptil 95 minutter.
6. Grønn kjøring: [sjekk at den virker](#sjekk-at-den-nye-poden-svarer). Rød
   kjøring: åpne steget som er rødt, og finn det i
   [tabellen](#hva-et-rødt-steg-betyr).

Kjøringen bruker `main` i dette repoet til alt annet enn appkoden: manifest,
botmappe, modell og vakter. Har du rettet noe her, merger du først og deployer
så samme SHA på nytt.

En feil i selve muninn eller yggdrasil rettes i det repoet. Der kan bare eieren
merge. Er eieren borte, ruller du tilbake eller slår av det som feiler herfra.

## Deploy muninn fra terminalen

Du trenger en klone av dette repoet, `gh` (innlogget), `git`, `jq`, `shasum`,
`kubectl` med kontekst `prod-gcp`, og naisdevice. Kjør fra roten av repoet:

```sh
DRY_RUN=1 scripts/deploy.sh <sha>
scripts/deploy.sh <sha>
```

Den første linjen starter ingenting. Den sjekker SHA-en og upstream-pinnen, men
ikke de andre vaktene, og er i orden når siste linje sier
`starter ikke workflowen`. Den andre starter arbeidsflyten, venter på den og
sjekker at podden kjører SHA-en.

**Ikke bruk `make deploy`.** Den tar alltid nyeste muninn `main`.

Sier skriptet «Ikke start på nytt», er deployen allerede i gang. Følg kjøringen i stedet.

yggdrasil har ikke noe skript:

```sh
gh workflow run deploy-yggdrasil.yml -R navikt/melosys-muninn --ref main -f yggdrasil_ref=<sha> -f cluster=prod-gcp
```

## Sjekk at den nye poden svarer

1. Kjøringen er grønn. Steget **Deploy to nais** venter til poden er klar, og
   slutter med `Status: success: Deployment completed successfully.`
2. muninn: åpne <https://melosys-muninn.ansatt.nav.no/chat> og still boten et
   spørsmål. Du må være med i brukergruppen for muninn.
3. yggdrasil: still boten et kodespørsmål, for eksempel «Hvem kaller
   SaksrelasjonService.finnVedRinaSaksnummer i melosys-eessi?». Svaret skal ha
   lenker til koden på github.com.

Med `kubectl` og naisdevice kan du se selv hvilken SHA muninn kjører, og om poden er klar:

```sh
kubectl --context prod-gcp -n teammelosys get deploy melosys-muninn -o jsonpath='{.spec.template.spec.containers[?(@.name=="melosys-muninn")].env[?(@.name=="MUNINN_REF")].value}'
kubectl --context prod-gcp -n teammelosys get pod -l app=melosys-muninn
```

## Hva et rødt steg betyr

Er kjøringen rød **før** steget «Deploy to nais», er ingenting endret i prod.
Den gamle poden kjører videre.

| Steg | Hva det betyr | Hva du gjør |
|---|---|---|
| The ref must be a tag or a full commit SHA | Du ga en gren eller en kort SHA | Bruk alle 40 tegnene |
| Check out public muninn / yggdrasil | SHA-en finnes ikke | Kopier den på nytt |
| WIKI_MODEL_ROOTS … needs a muninn ref that reads it, WIKI_QUIZ_BANKS … carrying #988, The ref carries the nais entrypoint | SHA-en er eldre enn det oppsettet her krever | Ta en nyere SHA |
| A Gemini 3+ bot model needs a muninn ref carrying #1003 | Muninn-koden er for gammel for modellen boten bruker | Ta en nyere SHA, eller se [Lenger tilbake](#lenger-tilbake-enn-18-desember-2026) |
| WIKI_QUIZ_BANKS … 30/90-day, A bot that runs wiki-sok …, No placeholder …, … usable shape, Derive the Vertex base URL …, Overlay the bot folder … | Som regel en feil på `main` i dette repoet | Les meldingen. Angre PR-en som innførte feilen |
| build/Dockerfile.nais still mirrors upstream's build and entrypoint | Oppstarten i muninn er en annen enn den bildet vårt er bygget for | Se [Pinnen stemmer ikke](#pinnen-stemmer-ikke) |
| Build and push, Pull the pushed image | Bygget feilet, eller registeret svarte ikke | Start en ny kjøring. Feiler den likt, les loggen |
| The image …, The app user …, The baked embedding model …, The answer scanner …, The fag wiki search server …, rg, the embedding model and git …, The entrypoint refuses … | Det ferdige bildet oppfører seg ikke som det skal | Ikke fjern sjekken. Ta SHA-en som virket sist |
| Scan the pushed image | Et kjent sikkerhetshull | Se [Skanningen stopper](#skanningen-stopper) |
| Deploy to nais | Poden ble ikke klar i tide, eller nais avviste manifestet | Se under |

**«Deploy to nais» er rødt.** Nå kan prod være endret.

- muninn: den gamle poden svarer til den nye er klar. Den nye kan ha kjørt
  migreringer alt. Den prøver også videre, og kan overta senere.
- yggdrasil: den gamle poden er stoppet først. Logger den nye `Indexed …`, bygger
  den fortsatt indeksen og blir klar av seg selv. Da skal du bare vente.

Finn årsaken med `kubectl --context prod-gcp -n teammelosys get pod -l app=<app>`
og `kubectl --context prod-gcp -n teammelosys logs <pod>`. Legg til `--previous`
hvis poden har startet på nytt. Så retter du, eller ruller tilbake.

### Skanningen stopper

Skanningen bruker dagens database over sårbarheter. Den kan derfor stoppe en SHA
som var grønn i går. Loggen viser pakke, versjon og CVE for hvert funn.

- Ligger funnet i grunnbildet (`openssl`, `libc6` og lignende), hjelper ingen annen
  SHA: alle bygges på samme grunnbilde. Bytt det:
  [The mirror in GAR](runtime-image.md#the-mirror-in-gar).
- Ligger funnet i en npm-pakke, kan en annen SHA være uten det.
- Et `HIGH` som har en rettet versjon, kan godtas for en periode:
  [Accepted findings with a fix](runtime-image.md#accepted-findings-with-a-fix).
  Et `CRITICAL` kan aldri godtas.

**Unntakene har sluttdato.** `until` i `build/trivy-unntak.json` og
`build/trivy-unntak-yggdrasil.json` er siste gyldige dag. Etter den stopper hver
deploy av appen, også en tilbakerulling. Den 19. desember 2026 var datoen 6.
januar 2027 i begge, og [#46](https://github.com/navikt/melosys-muninn/pull/46)
var åpen for å flytte den til 17. februar.

### Pinnen stemmer ikke

- SHA-en er **nyere** enn den i prod: muninn har endret oppstarten. Speil
  endringen og lag ny pin:
  [What the deploy checks](runtime-image.md#what-the-deploy-checks-before-it-deploys).
- SHA-en er **eldre**: pinnen er flyttet siden den ble deployet. Angre PR-en som
  [sist endret pinnen](https://github.com/navikt/melosys-muninn/commits/main/build/upstream-dockerfile-pin.txt),
  med speilingen i `build/`, og deploy SHA-en. Er pinnen flyttet flere ganger
  siden, angrer du dem alle, den nyeste først. Før neste nye SHA må pinnen fram igjen.

## Rull tilbake

En tilbakerulling er en vanlig deploy av en eldre SHA. `kubectl rollout undo` går
ikke: teamet har ikke den tilgangen.

1. List de siste kjøringene. Bruk `deploy-yggdrasil.yml` i første linje for yggdrasil.

   ```sh
   flyt=deploy.yml
   gh run list -R navikt/melosys-muninn --workflow "$flyt" -L 5 --json databaseId,createdAt --jq '.[] | "\(.databaseId) \(.createdAt)"' |
     while read -r id tid; do
       steg=$(gh run view "$id" -R navikt/melosys-muninn --json jobs --jq '.jobs[].steps[] | select(.name == "Deploy to nais") | .conclusion' < /dev/null)
       sha=$(gh run view "$id" -R navikt/melosys-muninn --log < /dev/null | grep -E '^[^"]*"(muninn|yggdrasil)_ref": "' | grep -oE '[0-9a-f]{40}')
       echo "$tid  Deploy to nais: ${steg:-ikke ferdig}  ${sha:-ingen SHA}"
     done
   ```

   `success` betyr at SHA-en kom i prod. `failure` betyr at den kan ha vært der.
   `skipped` betyr at kjøringen stoppet før. Uten terminal: åpne kjøringen, velg
   jobben, åpne «Deploy to nais» og se etter `MUNINN_SHA` eller `YGGDRASIL_SHA`.
   SHA-en GitHub viser øverst på kjøringen, er dette repoets, ikke appens. Loggene
   slettes etter 90 dager.
2. Velg den nyeste med `success` fra før feilen begynte.
3. For yggdrasil: gjør sjekken i [yggdrasil](#yggdrasil) først.
4. [Deploy den](#deploy-fra-github).

Kom feilen med en endring i dette repoet, hjelper det ikke med en eldre SHA.
Angre PR-en her, merge, og deploy samme SHA på nytt.

**Databasen rulles ikke tilbake.** Migreringene den nye versjonen kjørte, blir
værende, og den eldre koden må tåle dem.

**Ikke trykk «Re-run» på en gammel kjøring.** Den henter dette repoet slik det var
da, med gammelt manifest, gammel modell og gamle vakter. Et manifest fra før
`pointInTimeRecovery` ble slått på, slår den av igjen. Da starter databasen på
nytt, og loggene du kunne gjenopprettet fra, blir slettet.

### Sist kjente gode SHA

Lest fra loggene 19. desember 2026. Kjør listen over for å få de ferske.

| App | SHA | Deployet | Kjøring |
|---|---|---|---|
| muninn, i prod | `ea6647ce269bfb4ba81ce8b1195e507f65196823` | 18. desember 2026 | [50304416552](https://github.com/navikt/melosys-muninn/actions/runs/50304416552) |
| muninn, forrige | `283e85ccdf7c8ac2f13cbbda10cb582bfa54cea9` | 18. desember 2026 | [50250566298](https://github.com/navikt/melosys-muninn/actions/runs/50250566298) |
| yggdrasil, i prod | `57e336c69d941aff8ec82f9b3a3cc9baf7792284` | 9. desember 2026 | [48355530284](https://github.com/navikt/melosys-muninn/actions/runs/48355530284) |

### Lenger tilbake enn 18. desember 2026

Deployen avviser alle muninn-SHA-er som var i prod før 18. desember 2026. Boten
bruker en Gemini 3-modell, og den krever
[muninn #1003](https://github.com/RuneLind/muninn/pull/1003).

Må du likevel lenger tilbake, setter du først boten tilbake til den gamle modellen:

1. Åpne [#45](https://github.com/navikt/melosys-muninn/pull/45) og trykk **Revert**. Merge PR-en du får.
2. Deploy den gamle SHA-en. De andre vaktene gjelder fortsatt.

### yggdrasil

Rull aldri tilbake til en SHA med lavere `EXTRACTOR_VERSION` enn indeksen har.
Poden blir klar og kjøringen grønn, men den nekter å oppdatere indeksen. Boten
svarer da fra gammel kode, og ingenting varsler. Se tallet for en SHA slik:

```sh
gh api -H 'Accept: application/vnd.github.raw' 'repos/RuneLind/yggdrasil/contents/src/indexer/index.ts?ref=<sha>' | grep 'EXTRACTOR_VERSION ='
```

Sammenlign med alle SHA-er i listen over som er deployet etterpå, også de med
`failure`: en rød kjøring kan ha rukket å bygge indeksen.

Den 19. desember 2026 fantes det ingen SHA å rulle tilbake til. `57e336c` har
versjon 12, og den eneste eldre som har vært i prod, `1757f7f`, har 9. Feiler
yggdrasil, retter du framover eller lar den være nede.

## Mistet database

| App | Hva som går tapt | Hva som ikke gjør det |
|---|---|---|
| muninn | Chattene, svar på spørsmålskort og quizvurderinger som ikke er eksportert, og brukernes innstillinger | Wikiene (bøtter, med original hos den som publiserer), boten (dette repoet) |
| yggdrasil | Bare indeksen. Neste deploy bygger den på nytt fra åpne repoer, på opptil 95 minutter | Alt |

nais tar sikkerhetskopi av begge hver natt klokken 02 UTC og beholder de sju
siste. For muninn kan du også velge et tidspunkt de siste sju dagene, fra første
deploy med `pointInTimeRecovery: true` i `nais/app.yaml`.

Kopiene og loggene har også med rader som er slettet i appen. Slettet chat kan
derfor hentes fram i opptil sju dager til. nais lager i tillegg en daglig kopi
utenfor Google, og dokumentasjonen sier ikke hvor lenge den blir liggende.

## Gjenopprett databasen

> **Aldri prøvd her.** Stegene er satt sammen av dokumentasjonen til
> [nais](https://doc.nais.io/persistence/cloudsql/how-to/restore-from-backup/) og
> [Google](https://docs.cloud.google.com/sql/docs/postgres/backup-recovery/restore).
> Spør nais-teamet på Slack før du overskriver noe.

Du trenger `gcloud` og `nais` (innlogget) og naisdevice. yggdrasil trenger du
ikke gjenopprette. Er instansen borte, lager nais en ny ved neste deploy, se
[First deploy](yggdrasil.md#first-deploy).

### Hent fram noe, uten å røre databasen i prod

Velg dette når noe er slettet eller ødelagt, og resten er i orden. Du får en
**ny** instans med dataene slik de var på et tidspunkt (UTC):

```sh
gcloud sql instances clone melosys-muninn melosys-muninn-kopi --point-in-time '2026-12-19T08:00:00Z' --project teammelosys-prod-a472
```

nais kjenner ikke den nye instansen. Slik kobler du deg til, eller får appen over
på den: [Connect to a cloned database](https://doc.nais.io/persistence/cloudsql/how-to/connect-to-cloned/).
Den inneholder chatten til kolleger og koster penger. Slett den når du er ferdig.

### Overskriv databasen med en nattkopi

Velg dette bare når databasen er ubrukelig. **Alt skrevet etter kopien blir borte,
og loggene for å velge tidspunkt slettes.** Appen er nede imens.

1. Finn kopien, og noter `ID`:

   ```sh
   gcloud sql backups list --instance melosys-muninn --project teammelosys-prod-a472
   ```
2. Stopp muninn, så den ikke skriver underveis:

   ```sh
   nais app stop melosys-muninn --team teammelosys --environment prod-gcp
   ```
3. Gjenopprett, og vent til operasjonen er `DONE`:

   ```sh
   gcloud sql backups restore <id> --restore-instance=melosys-muninn --project teammelosys-prod-a472
   gcloud sql operations list --instance melosys-muninn --limit 5 --project teammelosys-prod-a472
   ```
4. Start muninn med én replika, aldri flere. Den kjører migreringene som mangler:

   ```sh
   nais app set replicas melosys-muninn --team teammelosys --environment prod-gcp --min 1 --max 1
   ```
5. Google setter innstillingene for sikkerhetskopi tilbake til standard. Deploy
   SHA-en som er i prod på nytt, og sjekk at `pointInTimeRecoveryEnabled` er `true`:

   ```sh
   gcloud sql instances describe melosys-muninn --project teammelosys-prod-a472 --format='yaml(settings.backupConfiguration)'
   ```
6. [Sjekk at muninn svarer](#sjekk-at-den-nye-poden-svarer). Rader som var slettet
   etter kopien, er tilbake, også chat som skulle vært slettet.

### Hele instansen er slettet

Kontakt nais-teamet med en gang. Google beholder kopiene av en slettet instans i
fire dager, og kan gjenopprette den bare hvis de får beskjed
[innen da](https://docs.cloud.google.com/sql/docs/postgres/backup-recovery/backups).
Ikke deploy muninn først: da lager nais en ny, tom instans med samme navn. En tom
database må settes opp for hånd, se [db-setup.md](db-setup.md).
