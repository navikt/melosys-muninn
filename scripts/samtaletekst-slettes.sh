#!/usr/bin/env bash
# Sletter denne muninn-SHA-en samtaletekst når nais/app.yaml ber om det?
#   samtaletekst-slettes.sh <nais/app.yaml> <muninns src/config.ts>
# Skriver én linje. Kode 0: alt i orden. Kode 1: linjen er et varsel.
# Den ene regelen bak varselet i både deploy.yml og deploy.sh.
set -uo pipefail

ukjent() { echo "fikk ikke sjekket om denne muninn-SHA-en sletter samtaletekst: kunne ikke lese $1"; exit 1; }

grep -Eq '^[^#]*[^[:alnum:]_#]CHAT_TEXT_RETENTION_DAYS([^[:alnum:]_]|$)' "$1" 2> /dev/null
case $? in
  0) ;;
  1) echo "nais/app.yaml setter ikke CHAT_TEXT_RETENTION_DAYS, så ingenting å sjekke"; exit 0 ;;
  *) ukjent nais/app.yaml ;;
esac
grep -qF CHAT_TEXT_RETENTION_DAYS "$2" 2> /dev/null
case $? in
  0) echo "denne muninn-SHA-en sletter samtaletekst" ;;
  1) echo "denne muninn-SHA-en sletter ikke samtaletekst (den mangler RuneLind/muninn#1009, fc59d8e8). Poden beholder samtalene til en nyere SHA deployes"; exit 1 ;;
  *) ukjent "src/config.ts i muninn" ;;
esac
