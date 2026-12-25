// Brukes av samtaletekst.test.ts og svarsjekk.test.ts.
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const les = (...del: string[]) => readFileSync(path.join(import.meta.dir, "..", ...del), "utf8");

// Kjører hele scripts/deploy.sh mot falske `gh`, `git` og `kubectl`, på samme måte som
// deploy-skript.test.ts. Den falske gh-en skriver ned et forsøk på å starte
// workflowen og avviser det, så ingenting når GitHub.
const DEPLOY_SHA = "d".repeat(40);
export const MUNINN_SHA = "a".repeat(40);

// `filer` har stien i repoet som nøkkel. De fire filene varslene leser, må gis
// av testen; en som mangler, kan ikke hentes.
export function deploySh(dir: string, filer: Record<string, string>, dryRun: string, utenTmpMappe = false) {
  const [bin, mappe, startet] = [path.join(dir, "bin"), path.join(dir, "filer"), path.join(dir, "startet")];
  mkdirSync(bin, { recursive: true });
  mkdirSync(mappe);
  const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
  const alle: Record<string, string> = {
    // Bare linjen deploy.sh leser: hele fila gir av og til brutt rør der (#51).
    ".github/workflows/deploy.yml": "  MUNINN_REPO: RuneLind/muninn\n",
    "nais/vars.json": les("nais", "vars.json"),
    Dockerfile: "FROM scratch\n",
    "scripts/docker-entrypoint.sh": "#!/bin/sh\n",
    "package.json": '{"scripts":{"start":"x"}}',
    "build/upstream-dockerfile-pin.txt": `sha256 Dockerfile ${sha256("FROM scratch\n")}\nsha256 scripts/docker-entrypoint.sh ${sha256("#!/bin/sh\n")}\nscripts.start x\n`,
    ...filer,
  };
  for (const [sti, innhold] of Object.entries(alle)) {
    mkdirSync(path.dirname(path.join(mappe, sti)), { recursive: true });
    writeFileSync(path.join(mappe, sti), innhold);
  }
  const stubb = (navn: string, kropp: string) => {
    writeFileSync(path.join(bin, navn), `#!/bin/bash\n${kropp}`);
    chmodSync(path.join(bin, navn), 0o755);
  };
  stubb("gh", `case "$*" in
  "api repos/navikt/melosys-muninn/commits/main --jq .sha") echo ${DEPLOY_SHA} ;;
  "api repos/RuneLind/muninn/commits/${MUNINN_SHA} --jq .sha") echo ${MUNINN_SHA} ;;
  "api -H Accept: application/vnd.github.raw repos/"*"/contents/"*)
    sti=\${4#*/contents/}; sti=\${sti%%\\?ref=*}
    case "$sti" in
      nais/* | bots/* | build/* | .github/*) riktig="repos/navikt/melosys-muninn/contents/$sti?ref=${DEPLOY_SHA}" ;;
      *) riktig="repos/RuneLind/muninn/contents/$sti?ref=${MUNINN_SHA}" ;;
    esac
    [ "$4" = "$riktig" ] || { echo "feil repo eller ref: $*" >&2; exit 97; }
    cat "${mappe}/$sti" ;;
  "workflow run "*) echo "$*" > "${startet}"; exit 1 ;;
  *) echo "uventet gh-kall: $*" >&2; exit 97 ;;
esac
`);
  stubb("git", `case "$*" in
  *"rev-parse HEAD") echo ${DEPLOY_SHA} ;;
  "ls-remote --refs "*) printf '%s\\trefs/heads/main\\n' ${MUNINN_SHA} ;;
  *) exit 97 ;;
esac
`);
  stubb("kubectl", "exit 1\n");
  if (utenTmpMappe) stubb("mktemp", `case "$*" in *-d*) echo "mktemp: mkdtemp failed" >&2; exit 1 ;; esac\nPATH=\${PATH#*:} exec mktemp "$@"\n`);
  const p = Bun.spawnSync(["bash", path.join(import.meta.dir, "deploy.sh"), MUNINN_SHA], {
    env: { PATH: `${bin}:${process.env.PATH}`, HOME: dir, TMPDIR: dir, DRY_RUN: dryRun },
  });
  return {
    kode: p.exitCode,
    ut: p.stdout.toString(),
    feil: p.stderr.toString(),
    startet: existsSync(startet) ? readFileSync(startet, "utf8") : "",
    rester: readdirSync(dir).filter((f) => !["bin", "filer", "startet"].includes(f)),
  };
}
