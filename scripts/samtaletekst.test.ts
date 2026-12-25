// Det velkomstteksten lover om sletting, må være det poden gjør: tallet i
// bots/melosys/welcome.md og CHAT_TEXT_RETENTION_DAYS i nais/app.yaml er to
// filer ingen deploy sammenligner. Under: varselet om en muninn-SHA som ikke
// sletter, i deploy.yml og i deploy.sh. Begge bruker samtaletekst-slettes.sh.
import { afterAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { stegKropp } from "./arbeidsflyt-steg.ts";
import { deploySh as kjørDeploySh, MUNINN_SHA } from "./deploy-sh-stubb.ts";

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

  // docs/drift.md: den som slår av sjekken, tar ut det ene avsnittet. Testen ser
  // ikke på config.json, så en hasteretting kan ta ut bare innstillingen.
  // Er avsnittet alt tatt ut, er det ingenting å ta.
  test("alt om sjekken av svarene står i ett avsnitt, og «Ikke lim inn navn» står i et annet", () => {
    const avsnitt = les("bots", "melosys", "welcome.md").split(/\n\s*\n/);
    const resten = avsnitt.filter((a) => !a.startsWith("**Svar fra fagwikien blir sjekket"));
    expect(avsnitt.length - resten.length).toBeLessThanOrEqual(1);
    expect(resten.filter((a) => /sjekk|setning|påstand|tallet|fagwikien/i.test(a))).toEqual([]);
    expect(resten.filter((a) => a.startsWith("**Ikke lim inn navn"))).toHaveLength(1);
  });

  test("avsnittet om sjekken, når det står der, sier at en kan trykke på tallet etter en påstand", () => {
    const avsnitt = les("bots", "melosys", "welcome.md").split(/\n\s*\n/).filter((a) => a.startsWith("**Svar fra fagwikien blir sjekket"));
    expect(avsnitt.filter((a) => !/Trykk på tallet etter en påstand/.test(a))).toEqual([]);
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

describe("deploy.sh: det samme varselet før workflowen startes", () => {
  const app = les("nais", "app.yaml");
  // Boten uten answerSources og startPage, så bare varselet om samtaletekst kan slå til.
  const deploySh = (filer: Record<string, string>, dryRun: string, utenTmpMappe = false) =>
    kjørDeploySh(path.join(tmp, String(++n)), { "bots/melosys/config.json": "{}", "src/bots/config.ts": "\n", ...filer }, dryRun, utenTmpMappe);

  test("en eldre SHA: tørrkjøringen varsler og fullfører", () => {
    const r = deploySh({ "nais/app.yaml": app, "src/config.ts": UTEN }, "1");
    expect(r.ut).toContain(`\n  ADVARSEL: ${SLETTER_IKKE}`);
    expect({ kode: r.kode, feil: r.feil, startet: r.startet, rester: r.rester }).toEqual({ kode: 0, feil: "", startet: "", rester: [] });
  });

  test("en eldre SHA: en ekte deploy varsler og går videre til å starte workflowen", () => {
    const r = deploySh({ "nais/app.yaml": app, "src/config.ts": UTEN }, "");
    expect(r.ut).toContain(`\n  ADVARSEL: ${SLETTER_IKKE}`);
    expect(r.startet).toContain(`workflow run deploy.yml -R navikt/melosys-muninn --ref main -f muninn_ref=${MUNINN_SHA}`);
  });

  test("en SHA som sletter: ingen advarsel", () => {
    const r = deploySh({ "nais/app.yaml": app, "src/config.ts": MED }, "1");
    expect(r.ut).toContain("\ndenne muninn-SHA-en sletter samtaletekst\n");
    expect(r.ut).not.toContain("ADVARSEL");
    expect({ kode: r.kode, feil: r.feil }).toEqual({ kode: 0, feil: "" });
  });

  test("kan ikke lage en midlertidig mappe: varsler og går videre til å starte workflowen", () => {
    const r = deploySh({ "nais/app.yaml": app, "src/config.ts": MED }, "", true);
    expect(r.ut).toContain("\n  ADVARSEL: fikk ikke sjekket om denne muninn-SHA-en sletter samtaletekst\n");
    expect(r.feil).not.toContain("mktemp");
    expect(r.startet).toContain("workflow run deploy.yml");
  });

  test("en fil som ikke kan hentes: varsler og fullfører", () => {
    for (const filer of [{ "src/config.ts": MED }, { "nais/app.yaml": app }]) {
      const r = deploySh(filer, "1");
      expect(r.ut).toContain("\n  ADVARSEL: fikk ikke sjekket om");
      expect({ kode: r.kode, feil: r.feil }).toEqual({ kode: 0, feil: "" });
    }
  });
});
