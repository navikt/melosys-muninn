#!/usr/bin/env bash
# Starter jira-sok-imaget slik poden gjør, uten nettverk og med en oppdiktet
# Jira-fil, og sjekker at begge verktøyene svarer. Sjekker også at imaget nekter
# å starte uten å vite hvor filen ligger.
#
#   scripts/jira-sok-bildesjekk.sh <image>
set -euo pipefail

img=${1:?bruk: jira-sok-bildesjekk.sh <image>}
pod=(--read-only --tmpfs /tmp --user 1069:1069 --network none)

rc=0
ut=$(docker run --rm "${pod[@]}" "$img" 2>&1) || rc=$?
if [ "$rc" -eq 0 ] || ! grep -qF 'JIRA_SOK_BUCKET og JIRA_SOK_PROSJEKTNUMMER må være satt' <<< "$ut"; then
  echo "::error::imaget skulle nektet å starte uten bøtte (exit $rc): $ut"; exit 1
fi

tmp=$(mktemp -d)
id=
trap '[ -z "$id" ] || docker rm -f "$id" > /dev/null; rm -rf "$tmp"' EXIT
cat > "$tmp/jira.json" <<'JSON'
{"versjon":1,"sisteEndring":"2026-01-02","saker":[{"sak":"MELOSYS-1","tittel":"Oppdiktet sak","status":"Ferdig","type":"Oppgave","epic":null,"epicTittel":null,"etiketter":[],"endret":"2026-01-02","tekst":"Noen vil spille trekkspill."}]}
JSON
chmod 755 "$tmp"; chmod 644 "$tmp/jira.json"

id=$(docker run -d "${pod[@]}" -v "$tmp/jira.json:/jira.json:ro" -e JIRA_SOK_FIL=/jira.json "$img")
docker exec "$id" bun -e '
  const url = "http://127.0.0.1:8080";
  for (let i = 0; i < 50 && !(await fetch(`${url}/api/ready`).then((r) => r.ok, () => false)); i++) await Bun.sleep(200);
  const kall = async (name, args) => {
    const r = await fetch(`${url}/mcp`, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
    return (await r.json()).result.content[0].text;
  };
  const treff = await kall("jira_sok", { tekst: "trekkspillet" });
  const sak = await kall("jira_les", { sak: "MELOSYS-1" });
  const ok = treff.includes("https://nav.atlassian.net/browse/MELOSYS-1") && sak.endsWith("Noen vil spille trekkspill.");
  console.log(ok ? "jira_sok og jira_les svarer" : `uventet svar:\n${treff}\n${sak}`);
  process.exit(ok ? 0 : 1);
' || { echo "::error::serveren svarer ikke som ventet"; docker logs "$id"; exit 1; }

# Et image som ikke hører på stoppsignalet, holder poden oppe til fristen går ut.
docker stop -t 10 "$id" > /dev/null
rc=$(docker inspect -f '{{.State.ExitCode}}' "$id")
if [ "$rc" -ne 0 ]; then echo "::error::serveren stoppet ikke ordentlig (exit $rc)"; exit 1; fi
echo "serveren stopper på signal"
