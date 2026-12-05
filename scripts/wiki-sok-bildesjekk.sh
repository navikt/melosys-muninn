#!/usr/bin/env bash
# Sjekker fagwiki-søket i et bygget image, slik poden kjører det: lesebeskyttet
# rotfilsystem, /tmp som tmpfs, uten nettverk og som UID 1069. Selve sjekken er
# build/wiki-sok-bildesjekk.ts, montert inn lesebeskyttet; imaget har ikke skall.
#
#   scripts/wiki-sok-bildesjekk.sh <image>
set -euo pipefail

IMG=${1:?bruk: $0 <image>}
PROBE=$(cd "$(dirname "$0")/../build" && pwd) || { echo "::error::fant ikke build/ ved siden av scripts/"; exit 1; }

docker run --rm --read-only --network none --user 1069:1069 \
  --tmpfs /tmp:rw,mode=1777,size=64m \
  -e LOG_DIR=none \
  -v "$PROBE:/probe:ro" \
  --entrypoint bun "$IMG" /probe/wiki-sok-bildesjekk.ts \
  || { echo "::error::fagwiki-søket (/app/nais-skanner/build/wiki-sok.ts) besto ikke sjekken i imaget"; exit 1; }
