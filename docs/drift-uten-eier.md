# Drift når eieren er borte

- **Appen er nede etter en deploy?** Gå til [Rull tilbake](#rull-tilbake).
- **Kjøringen er rød?** Finn steget i [tabellen](#rød-kjøring).
- **Data er borte?** Ikke deploy. Les [siste avsnitt](#data-er-borte) først.

Repoet deployer to apper: `melosys-muninn` (chatten og wikiene) og `melosys-yggdrasil` (kodesøket boten bruker).
Alle i GitHub-teamet `teammelosys` kan merge og deploye her. Merge alene deployer ingenting. Bare eieren
(`RuneLind`) kan merge i repoene til muninn og yggdrasil, så en feil i den koden må vente. Er yggdrasil ødelagt,
lar du den være nede. Chatten og wikiene virker uten, og boten har beskjed om å si at den ikke kan slå opp kode.

## Deploy en bestemt SHA

Du trenger alle 40 tegnene i SHA-en. Er den nyere enn den i prod, les først [migreringene den har med
seg](db-setup.md#migrations-while-the-old-pod-writes). Sjekk også at ingen annen deploy av samme app pågår.

**Fra GitHub:**

1. Åpne [deploy](https://github.com/navikt/melosys-muninn/actions/workflows/deploy.yml) (muninn) eller
   [deploy-yggdrasil](https://github.com/navikt/melosys-muninn/actions/workflows/deploy-yggdrasil.yml).
2. Trykk **Run workflow**. La grenen stå på `main`, lim inn SHA-en, og la `prod-gcp` stå.
3. Blir kjøringen grønn, still boten et spørsmål på <https://melosys-muninn.ansatt.nav.no/chat>.

**Fra terminalen.** For muninn trenger du en klone av repoet, `gh` (innlogget), `git`, `jq`, `shasum`, `kubectl`
og naisdevice. Start med en tørrkjøring fra roten av repoet:

```sh
DRY_RUN=1 scripts/deploy.sh <sha>
```

Siste linje skal slutte med `starter ikke workflowen`. Hvis ikke, stopp og les meldingen. Deploy så SHA-en:

```sh
scripts/deploy.sh <sha>
```

yggdrasil har ikke noe skript. Denne kommandoen starter deployen med en gang:

```sh
gh workflow run deploy-yggdrasil.yml -R navikt/melosys-muninn --ref main -f yggdrasil_ref=<sha> -f cluster=prod-gcp
```

- **Bruk aldri `make deploy`.** Den tar alltid nyeste muninn `main`.
- **Ikke trykk «Re-run» på en gammel kjøring.** Den bruker dette repoet slik det var da, med gammelt manifest og
  gammel bot. Start en ny kjøring.

**Hvis skriptet stopper med en feil**, betyr meldingen:

- `workflowen er trolig startet`: deployen er i gang. Finn kjøringen på GitHub og følg den.
- `workflowen feilet`: åpne lenken. Går kjøringen fortsatt, mistet skriptet bare kontakten.
- `workflowen er grønn …, men …`: deployen er ferdig, og bare sjekken etterpå feilet. Ikke deploy igjen. Still
  boten et spørsmål, og rull tilbake hvis den ikke svarer. Står det `forventet <sha>`, har kanskje noen andre
  deployet samtidig.
- Alt annet: deployen er ikke startet. Rett det meldingen sier. Sier den `klarte ikke å starte workflowen`, se
  på GitHub at det ikke kom en kjøring likevel. Kjør så skriptet igjen.

## Rull tilbake

Kom feilen med en PR i dette repoet, hjelper ikke en eldre SHA. Revert PR-en her, merge, og deploy samme SHA på
nytt. Ellers deployer du den siste SHA-en som virket:

1. Åpne appens arbeidsflyt (lenkene over), og der en grønn kjøring fra før feilen begynte.
2. Åpne jobben og steget «Deploy to nais», og les `MUNINN_SHA` eller `YGGDRASIL_SHA`. SHA-en GitHub viser øverst
   på kjøringen, er dette repoets.
3. Gjør sjekken for appen under, og [deploy SHA-en](#deploy-en-bestemt-sha).

Migreringer rulles ikke tilbake. Den eldre koden må tåle databasen slik den er nå.

**muninn.** Deployen avviser noen eldre SHA-er. Tørrkjøringen ser ikke det. Sjekk din slik, det starter ingenting:

```sh
sha=<sha>
gh api -H 'Accept: application/vnd.github.raw' \
  'repos/navikt/melosys-muninn/contents/.github/workflows/deploy.yml?ref=main' |
  grep -oE '[A-Z]+_MIN_COMMIT: [0-9a-f]{40}' | while read -r name min; do
    echo "$name $(gh api "repos/RuneLind/muninn/compare/$min...$sha" -q .status)"
  done
```

Alle linjene skal si `ahead` eller `identical`. Ellers:

- `SIGNATURE_MIN_COMMIT: behind`: SHA-en er for gammel for modellen boten bruker. Det gjelder alle som ble
  deployet før 18. desember 2026. Må du ha en av dem, revert
  [#45](https://github.com/navikt/melosys-muninn/pull/45) og merge først.
- En annen linje sier `behind`: ta en nyere SHA.

Stopper deployen på `upstream-pinnen`, er pinnen flyttet siden SHA-en var ute. Sett den til hashene for SHA-en i
en PR, og merge før du deployer. Se «That includes a rollback» i
[db-setup.md](db-setup.md#a-muninn-ref-that-adds-a-table). Flytt pinnen fram igjen før neste nyere SHA.

Den 19. desember 2026 var `ea6647ce269bfb4ba81ce8b1195e507f65196823` i prod. Den forrige var
`283e85ccdf7c8ac2f13cbbda10cb582bfa54cea9`, og den besto sjekken.

**yggdrasil.** Ta aldri en SHA med lavere `EXTRACTOR_VERSION` (i `src/indexer/index.ts`) enn den høyeste som har
kjørt. Da oppdateres ikke indeksen, og boten svarer fra gammel kode. Den 19. desember 2026 var `57e336c` i prod
med versjon 12. Den eneste eldre, `1757f7f`, har 9. Det var altså ingen SHA å rulle tilbake til.

## Rød kjøring

Er et steg før «Deploy to nais» rødt, er ingenting endret i prod.

| Rødt steg | Årsak | Gjør dette |
|---|---|---|
| `The ref must be a tag …`, `Check out public …` | SHA-en er feil, for kort eller en gren | Kopier alle 40 tegnene |
| `WIKI_MODEL_ROOTS in app.yaml …`, `WIKI_QUIZ_BANKS in app.yaml needs a muninn ref …`, `A Gemini 3+ bot model …`, `The ref carries the nais entrypoint` | SHA-en er for gammel | Ta en nyere, se [Rull tilbake](#rull-tilbake) |
| `WIKI_QUIZ_BANKS in app.yaml needs 30/90-day …`, `A bot that runs wiki-sok …`, `No placeholder survives …`, `The wiki bucket values …`, `The vars have a usable shape`, `Derive the Vertex base URL …`, `Overlay the bot folder …`, `The image contains exactly this repo's bots`, `The answer scanner …`, `The fag wiki search server …` | Som regel en feil i dette repoet, ikke i appen | Revert PR-en her som innførte feilen. En eldre SHA hjelper ikke |
| `build/Dockerfile.nais still mirrors …` | Pinnen passer ikke til SHA-en | Eldre SHA: se [Rull tilbake](#rull-tilbake). Nyere: behold SHA-en som er i prod, til eieren er tilbake |
| `Build and push the image`, `Pull the pushed image by digest`, `rg, the embedding model and git …` | Ofte nettet eller registeret. Den 16. desember 2026 feilet innloggingen i registeret fem ganger på rad | Start en ny kjøring. Les loggen hvis den feiler likt igjen |
| `The image carries no shell …`, `The app user cannot write …`, `The baked embedding model …`, `The entrypoint refuses …` | Bildet oppfører seg feil | Ta SHA-en som virket sist. Ikke fjern sjekken |
| `Scan the pushed image …` | `trivy failed` i loggen: skanneren eller nedlastingen av sårbarhetsdatabasen feilet | Start en ny kjøring |
| `Scan the pushed image …` | `Critical or fixable High` i loggen: et sikkerhetshull. De tre kjente har unntak til `until`-datoen i `build/trivy-unntak*.json` | Flytt til nyere DHI-base: [runtime-image.md](runtime-image.md#the-mirror-in-gar). En eldre SHA hjelper ikke mot hull i basen. Andre funn: [samme side](runtime-image.md#accepted-findings-with-a-fix) |
| `Deploy to nais` | Poden ble ikke klar i tide. Den gamle muninn-poden svarer som regel fortsatt. yggdrasil er nede, men kan være i gang med å indeksere | muninn: [rull tilbake](#rull-tilbake). yggdrasil: vent, og la den ellers være nede |

## Data er borte

Skriv ned klokkeslettet, og kontakt nais-teamet på Slack og eieren. Ikke deploy, og ikke opprett eller slett
noe. nais tar kopi av databasen hver natt og beholder som standard [de sju
siste](https://doc.nais.io/persistence/cloudsql/reference/#automated-backup). Er hele instansen slettet, si det
til nais straks: plattformen kan lage den på nytt av seg selv, men tom. Ingen har prøvd å gjenopprette den her.
