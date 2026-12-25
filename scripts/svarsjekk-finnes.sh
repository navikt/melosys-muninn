#!/usr/bin/env bash
# Sjekker denne muninn-SHA-en svar mot wikien når boten ber om det?
#   svarsjekk-finnes.sh <bots/melosys/config.json> <muninns src/bots/config.ts>
# Skriver én linje. Kode 0: alt i orden. Kode 1: linjen er et varsel.
# Den ene regelen bak varselet i både deploy.yml og deploy.sh.
set -uo pipefail

ukjent() { echo "fikk ikke sjekket om denne muninn-SHA-en sjekker svar mot wikien: kunne ikke lese $1"; exit 1; }

case $(jq -s 'if length == 1 then .[0] | has("answerSources") else error end' "$1" 2> /dev/null) in
  true) ;;
  false) echo "bots/melosys/config.json setter ikke answerSources, så ingenting å sjekke"; exit 0 ;;
  *) ukjent bots/melosys/config.json ;;
esac
grep -qF answerSources "$2" 2> /dev/null
case $? in
  0) echo "denne muninn-SHA-en sjekker svar mot wikien" ;;
  1) echo "denne muninn-SHA-en sjekker ikke svar mot wikien (den kjenner ikke answerSources). Velkomstteksten lover det likevel, til en nyere SHA deployes"; exit 1 ;;
  *) ukjent "src/bots/config.ts i muninn" ;;
esac
