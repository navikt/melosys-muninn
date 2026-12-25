#!/usr/bin/env bash
# Kjenner denne muninn-SHA-en answerSources og startPage, når boten har dem?
#   svarsjekk-finnes.sh <bots/melosys/config.json> <muninns src/bots/config.ts>
# Skriver én linje. Kode 0: alt i orden. Kode 1: linjen er et varsel.
# Den ene regelen bak varselet i både deploy.yml og deploy.sh.
set -uo pipefail

ukjent() { echo "fikk ikke sjekket om denne muninn-SHA-en kjenner innstillingene til boten: kunne ikke lese $1"; exit 1; }

satt=$(jq -rs 'if length == 1 then .[0] | ("answerSources", "startPage") as $i | select(has($i)) | $i else error end' "$1" 2> /dev/null) \
  || ukjent bots/melosys/config.json
if [ -z "$satt" ]; then
  echo "bots/melosys/config.json setter verken answerSources eller startPage, så ingenting å sjekke"
  exit 0
fi

mangler=
for innstilling in $satt; do
  grep -qF "$innstilling" "$2" 2> /dev/null
  case $?:$innstilling in
    0:*) ;;
    1:answerSources) mangler+=" answerSources: svar blir ikke sjekket mot wikien, selv om velkomstteksten lover det." ;;
    1:startPage) mangler+=" startPage: fagwikiens førsteside har ingen boks å spørre i, og en tom samtale har ingen eksempelspørsmål." ;;
    *) ukjent "src/bots/config.ts i muninn" ;;
  esac
done
if [ -n "$mangler" ]; then
  echo "denne muninn-SHA-en kjenner ikke alt i bots/melosys/config.json.$mangler En nyere SHA kan rette det"
  exit 1
fi
echo "denne muninn-SHA-en kjenner ${satt//$'\n'/ og }"
