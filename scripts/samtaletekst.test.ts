// Det velkomstteksten lover om sletting, må være det poden gjør: tallet i
// bots/melosys/welcome.md og CHAT_TEXT_RETENTION_DAYS i nais/app.yaml er to
// filer ingen deploy sammenligner. Under: varselet om en muninn-SHA som ikke
// sletter, i deploy.yml og i deploy.sh. Begge bruker samtaletekst-slettes.sh.
import { afterAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { stegKropp } from "./arbeidsflyt-steg.ts";

const rot = path.join(import.meta.dir, "..");
const les = (...del: string[]) => readFileSync(path.join(rot, ...del), "utf8");

const env = (Bun.YAML.parse(les("nais", "app.yaml").replace(/\{\{\s*\w+\s*\}\}/g, "x")) as {
  spec: { env: { name: string; value?: unknown }[] };
}).spec.env;
const verdier = (navn: string) => env.filter((e) => e.name === navn).map((e) => e.value);

describe("bots/melosys/welcome.md", () => {
  test("lover samme antall dager som nais/app.yaml sletter etter, og det er 90", () => {
    const dager = [...les("bots", "melosys", "welcome.md").matchAll(/(\d+)\s+dager/g)].map((m) => m[1]);
    expect(dager).toEqual(["90"]);
    expect(verdier("CHAT_TEXT_RETENTION_DAYS")).toEqual(["90"]);
  });

  // muninn kjører ikke slettejobben med SCHEDULER_ENABLED=false.
  test("ingenting i nais/app.yaml slår av slettejobben", () => {
    expect(verdier("SCHEDULER_ENABLED")).toEqual([]);
  });

  test("er på høyst 120 ord", () => {
    const ord = les("bots", "melosys", "welcome.md").split(/\s+/).filter((o) => /[\p{L}\p{N}]/u.test(o));
    expect(ord.length).toBeLessThanOrEqual(120);
  });
});

const STEG = "Warn when the muninn ref does not delete chat text";
const DEPLOY_YML = les(".github", "workflows", "deploy.yml");
const REGEL = path.join(import.meta.dir, "samtaletekst-slettes.sh");
const MED = 'retentionDays(env, "CHAT_TEXT_RETENTION_DAYS", refused);\n';
const UTEN = 'retentionDays(env, "WIKI_ANSWER_RETENTION_DAYS", refused);\n';
const SLETTER_IKKE = "denne muninn-SHA-en sletter ikke samtaletekst";

const tmp = mkdtempSync(path.join(tmpdir(), "deploy-samtaletekst-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

let n = 0;
function vakt(appYaml: string | null, configTs: string | null, medRegel = true) {
  const dir = path.join(tmp, String(++n));
  mkdirSync(path.join(dir, "deploy", "nais"), { recursive: true });
  mkdirSync(path.join(dir, "deploy", "scripts"), { recursive: true });
  mkdirSync(path.join(dir, "muninn", "src"), { recursive: true });
  if (medRegel && existsSync(REGEL)) copyFileSync(REGEL, path.join(dir, "deploy", "scripts", path.basename(REGEL)));
  if (appYaml !== null) writeFileSync(path.join(dir, "deploy", "nais", "app.yaml"), appYaml);
  if (configTs !== null) writeFileSync(path.join(dir, "muninn", "src", "config.ts"), configTs);
  // Som Actions kjører et steg uten `shell:`: `bash -e {0}`.
  const skript = path.join(dir, "steg.sh");
  writeFileSync(skript, stegKropp(DEPLOY_YML, STEG)!);
  const r = Bun.spawnSync(["bash", "-e", skript], { cwd: dir });
  return { kode: r.exitCode, ut: r.stdout.toString() };
}

describe("deploy.yml: varselet om at muninn-refen ikke sletter samtaletekst", () => {
  test("steget kjører i hver deploy: ingen betingelse, etter begge utsjekkene og før deployen", () => {
    const jobb = (Bun.YAML.parse(DEPLOY_YML) as {
      jobs: Record<string, { if?: unknown; steps: Record<string, any>[] }>;
    }).jobs["build-and-deploy"]!;
    expect(jobb.if).toBeUndefined();
    const nr = jobb.steps.findIndex((s) => s.name === STEG);
    expect(Object.keys(jobb.steps[nr]!).sort()).toEqual(["name", "run"]);
    const utsjekk = jobb.steps.flatMap((s, i) => (/^actions\/checkout@/.test(s.uses ?? "") ? [i] : []));
    expect(utsjekk).toHaveLength(2);
    expect(nr).toBeGreaterThan(Math.max(...utsjekk));
    expect(nr).toBeLessThan(jobb.steps.findIndex((s) => /^nais\/deploy\//.test(s.uses ?? "")));
  });

  test("den ekte app.yaml og en ref som kjenner variabelen: ingen varsel", () => {
    const r = vakt(les("nais", "app.yaml"), MED);
    expect(r.kode).toBe(0);
    expect(r.ut).toBe("denne muninn-SHA-en sletter samtaletekst\n");
  });

  // Et varsel og ikke en stopp: en stopp ville nektet tilbakerulling til
  // versjonen som kjørte da variabelen kom (ea6647ce).
  test("den ekte app.yaml og en eldre ref: varsler, men stopper ikke", () => {
    const r = vakt(les("nais", "app.yaml"), UTEN);
    expect(r.kode).toBe(0);
    expect(r.ut).toStartWith(`::warning::${SLETTER_IKKE}`);
  });

  test("variabelen bare i en kommentar: ingenting å sjekke", () => {
    const r = vakt('spec:\n  env:\n    # - name: CHAT_TEXT_RETENTION_DAYS\n    #   value: "90"\n', UTEN);
    expect(r.kode).toBe(0);
    expect(r.ut).toBe("nais/app.yaml setter ikke CHAT_TEXT_RETENTION_DAYS, så ingenting å sjekke\n");
  });

  test("en fil som ikke kan leses, varsler i stedet for å tie", () => {
    for (const r of [vakt(null, MED), vakt(les("nais", "app.yaml"), null), vakt(les("nais", "app.yaml"), MED, false)]) {
      expect(r.kode).toBe(0);
      expect(r.ut).toStartWith("::warning::fikk ikke sjekket om");
    }
  });
});

// Hele scripts/deploy.sh mot falske `gh`, `git` og `kubectl`, på samme måte som
// deploy-skript.test.ts. Den falske gh-en skriver ned et forsøk på å starte
// workflowen og avviser det, så ingenting når GitHub.
const DEPLOY_SHA = "d".repeat(40);
const MUNINN_SHA = "a".repeat(40);
function deploySh(filer: { "app.yaml"?: string; "config.ts"?: string }, dryRun: string, utenTmpMappe = false) {
  const dir = path.join(tmp, String(++n));
  const [bin, mappe, startet] = [path.join(dir, "bin"), path.join(dir, "filer"), path.join(dir, "startet")];
  mkdirSync(bin, { recursive: true });
  mkdirSync(mappe);
  const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
  const alle: Record<string, string> = {
    // Bare linjen deploy.sh leser: hele fila gir av og til brutt rør der (#51).
    "deploy.yml": "  MUNINN_REPO: RuneLind/muninn\n",
    "vars.json": les("nais", "vars.json"),
    Dockerfile: "FROM scratch\n",
    "docker-entrypoint.sh": "#!/bin/sh\n",
    "package.json": '{"scripts":{"start":"x"}}',
    "upstream-dockerfile-pin.txt": `sha256 Dockerfile ${sha256("FROM scratch\n")}\nsha256 scripts/docker-entrypoint.sh ${sha256("#!/bin/sh\n")}\nscripts.start x\n`,
    ...filer,
  };
  for (const [navn, innhold] of Object.entries(alle)) writeFileSync(path.join(mappe, navn), innhold);
  const stubb = (navn: string, kropp: string) => {
    writeFileSync(path.join(bin, navn), `#!/bin/bash\n${kropp}`);
    chmodSync(path.join(bin, navn), 0o755);
  };
  stubb("gh", `case "$*" in
  "api repos/navikt/melosys-muninn/commits/main --jq .sha") echo ${DEPLOY_SHA} ;;
  "api repos/RuneLind/muninn/commits/${MUNINN_SHA} --jq .sha") echo ${MUNINN_SHA} ;;
  *"repos/navikt/melosys-muninn/contents/nais/app.yaml?ref=${DEPLOY_SHA}") cat "${mappe}/app.yaml" ;;
  *"repos/RuneLind/muninn/contents/src/config.ts?ref=${MUNINN_SHA}") cat "${mappe}/config.ts" ;;
  *"/contents/"*"/app.yaml"* | *"/contents/"*"/config.ts"*) echo "feil repo eller ref: $*" >&2; exit 97 ;;
  "api -H Accept: application/vnd.github.raw repos/"*"/contents/"*)
    sti=\${4%%\\?ref=*}; cat "${mappe}/\${sti##*/}" ;;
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

describe("deploy.sh: det samme varselet før workflowen startes", () => {
  const app = les("nais", "app.yaml");

  test("en eldre SHA: tørrkjøringen varsler og fullfører", () => {
    const r = deploySh({ "app.yaml": app, "config.ts": UTEN }, "1");
    expect(r.ut).toContain(`\n  ADVARSEL: ${SLETTER_IKKE}`);
    expect({ kode: r.kode, feil: r.feil, startet: r.startet, rester: r.rester }).toEqual({ kode: 0, feil: "", startet: "", rester: [] });
  });

  test("en eldre SHA: en ekte deploy varsler og går videre til å starte workflowen", () => {
    const r = deploySh({ "app.yaml": app, "config.ts": UTEN }, "");
    expect(r.ut).toContain(`\n  ADVARSEL: ${SLETTER_IKKE}`);
    expect(r.startet).toContain(`workflow run deploy.yml -R navikt/melosys-muninn --ref main -f muninn_ref=${MUNINN_SHA}`);
  });

  test("en SHA som sletter: ingen advarsel", () => {
    const r = deploySh({ "app.yaml": app, "config.ts": MED }, "1");
    expect(r.ut).toContain("\ndenne muninn-SHA-en sletter samtaletekst\n");
    expect(r.ut).not.toContain("ADVARSEL");
    expect({ kode: r.kode, feil: r.feil }).toEqual({ kode: 0, feil: "" });
  });

  test("kan ikke lage en midlertidig mappe: varsler og går videre til å starte workflowen", () => {
    const r = deploySh({ "app.yaml": app, "config.ts": MED }, "", true);
    expect(r.ut).toContain("\n  ADVARSEL: fikk ikke sjekket om denne muninn-SHA-en sletter samtaletekst\n");
    expect(r.feil).not.toContain("mktemp");
    expect(r.startet).toContain("workflow run deploy.yml");
  });

  test("en fil som ikke kan hentes: varsler og fullfører", () => {
    for (const filer of [{ "config.ts": MED }, { "app.yaml": app }]) {
      const r = deploySh(filer, "1");
      expect(r.ut).toContain("\n  ADVARSEL: fikk ikke sjekket om");
      expect({ kode: r.kode, feil: r.feil }).toEqual({ kode: 0, feil: "" });
    }
  });
});
