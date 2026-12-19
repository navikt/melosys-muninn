// Kjører hele scripts/deploy.sh som tørrkjøring (DRY_RUN=1) mot falske `gh`,
// `git` og `kubectl`, så ingenting når GitHub eller klyngen. `gh workflow`
// avvises av den falske gh-en: en tørrkjøring skal aldri starte noe.
//
// deploy.yml er utvidet med 1 MiB kommentarer. Linjen som leser MUNINN_REPO
// avslutter lesingen tidlig, og med en rørledning under `pipefail` fikk
// skriveren da brutt rør og skriptet stoppet av og til på en god SHA. Med
// filen større enn rørbufferen skjer det hver gang, ikke av og til.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROT = join(import.meta.dir, "..");
const DEPLOY_SHA = "d".repeat(40);
const MUNINN_SHA = "a".repeat(40);
const DEPLOY_YML = readFileSync(join(ROT, ".github/workflows/deploy.yml"), "utf8");
const MUNINN_REPO = /^  MUNINN_REPO: (\S+)$/m.exec(DEPLOY_YML)![1]!;
let mappe: string;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

beforeAll(() => {
  mappe = mkdtempSync(join(tmpdir(), "deploy-skript-"));
  const bin = join(mappe, "bin");
  const filer = join(mappe, "filer");
  mkdirSync(bin);
  mkdirSync(filer);
  const dockerfile = "FROM scratch\n";
  const entrypoint = "#!/bin/sh\n";
  const start = "bun run src/index.ts";
  const fil: Record<string, string> = {
    "deploy.yml": DEPLOY_YML + `# ${"x".repeat(78)}\n`.repeat(13_108),
    "vars.json": readFileSync(join(ROT, "nais/vars.json"), "utf8"),
    Dockerfile: dockerfile,
    "docker-entrypoint.sh": entrypoint,
    "package.json": JSON.stringify({ scripts: { start } }),
    "upstream-dockerfile-pin.txt": `sha256 Dockerfile ${sha256(dockerfile)}\nsha256 scripts/docker-entrypoint.sh ${sha256(entrypoint)}\nscripts.start ${start}\n`,
  };
  for (const [navn, innhold] of Object.entries(fil)) writeFileSync(join(filer, navn), innhold);
  const stubb = (navn: string, kropp: string) => {
    writeFileSync(join(bin, navn), `#!/bin/bash\n${kropp}`);
    chmodSync(join(bin, navn), 0o755);
  };
  stubb("gh", `case "$*" in
  "api repos/navikt/melosys-muninn/commits/main --jq .sha") echo ${DEPLOY_SHA} ;;
  "api repos/${MUNINN_REPO}/commits/${MUNINN_SHA} --jq .sha") echo ${MUNINN_SHA} ;;
  "api -H Accept: application/vnd.github.raw repos/"*"/contents/"*)
    sti=\${4%%\\?ref=*}; cat "${filer}/\${sti##*/}" ;;
  *) echo "uventet gh-kall: $*" >&2; exit 97 ;;
esac
`);
  stubb("git", `case "$*" in
  *"rev-parse HEAD") echo ${DEPLOY_SHA} ;;
  "ls-remote --refs https://github.com/${MUNINN_REPO}") printf '%s\\trefs/heads/main\\n' ${MUNINN_SHA} ;;
  *) echo "uventet git-kall: $*" >&2; exit 97 ;;
esac
`);
  stubb("kubectl", "exit 1\n");
});

afterAll(() => rmSync(mappe, { recursive: true, force: true }));

function tørrkjør() {
  const p = Bun.spawnSync(["bash", join(ROT, "scripts/deploy.sh"), MUNINN_SHA], {
    env: { PATH: `${join(mappe, "bin")}:${process.env.PATH}`, HOME: mappe, TMPDIR: mappe, DRY_RUN: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  return { kode: p.exitCode, ut: p.stdout.toString(), feil: p.stderr.toString() };
}

test("en tørrkjøring på en god SHA fullfører hver gang, også når deploy.yml er større enn rørbufferen", () => {
  for (let i = 1; i <= 5; i++) {
    const r = tørrkjør();
    expect({ kjøring: i, kode: r.kode, feil: r.feil }).toEqual({ kjøring: i, kode: 0, feil: "" });
    expect(r.ut).toContain(`muninn-ref: ${MUNINN_SHA}\nupstream-pinnen stemmer\n`);
    expect(r.ut).toContain("DRY_RUN=1: starter ikke workflowen");
  }
}, 30_000);
