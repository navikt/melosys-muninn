// Det velkomstteksten lover om sletting, må være det poden gjør: tallet i
// bots/melosys/welcome.md og CHAT_TEXT_RETENTION_DAYS i nais/app.yaml er to
// filer ingen deploy sammenligner. Under: vakten i deploy.yml som varsler når
// muninn-refen ikke kjenner variabelen.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
const kropp = stegKropp(les(".github", "workflows", "deploy.yml"), STEG);

const tmp = mkdtempSync(path.join(tmpdir(), "deploy-samtaletekst-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

let n = 0;
function vakt(appYaml: string | null, configTs: string | null) {
  const dir = path.join(tmp, String(++n));
  mkdirSync(path.join(dir, "deploy", "nais"), { recursive: true });
  mkdirSync(path.join(dir, "muninn", "src"), { recursive: true });
  if (appYaml !== null) writeFileSync(path.join(dir, "deploy", "nais", "app.yaml"), appYaml);
  if (configTs !== null) writeFileSync(path.join(dir, "muninn", "src", "config.ts"), configTs);
  // Som Actions kjører et steg uten `shell:`: `bash -e {0}`.
  const skript = path.join(dir, "steg.sh");
  writeFileSync(skript, kropp!);
  const r = Bun.spawnSync(["bash", "-e", skript], { cwd: dir });
  return { kode: r.exitCode, ut: r.stdout.toString() };
}

const MED = 'retentionDays(env, "CHAT_TEXT_RETENTION_DAYS", refused);\n';
const UTEN = 'retentionDays(env, "WIKI_ANSWER_RETENTION_DAYS", refused);\n';

describe("deploy.yml: varselet om at muninn-refen ikke sletter samtaletekst", () => {
  test("den ekte app.yaml og en ref som kjenner variabelen: ingen varsel", () => {
    const r = vakt(les("nais", "app.yaml"), MED);
    expect(r.kode).toBe(0);
    expect(r.ut).not.toContain("::warning::");
    expect(r.ut).toContain("names it");
  });

  // Et varsel og ikke en stopp: en stopp ville nektet tilbakerulling til
  // versjonen som kjørte da variabelen kom (ea6647ce).
  test("den ekte app.yaml og en eldre ref: varsler, men stopper ikke", () => {
    const r = vakt(les("nais", "app.yaml"), UTEN);
    expect(r.kode).toBe(0);
    expect(r.ut).toContain("::warning::");
    expect(r.ut).toContain("keeps chat text until a later ref is deployed");
  });

  test("variabelen bare i en kommentar: ingenting å sjekke", () => {
    const r = vakt('spec:\n  env:\n    # - name: CHAT_TEXT_RETENTION_DAYS\n    #   value: "90"\n', UTEN);
    expect(r.kode).toBe(0);
    expect(r.ut).toContain("nothing to check");
  });

  test("en fil som ikke kan leses, varsler i stedet for å tie", () => {
    for (const r of [vakt(null, MED), vakt(les("nais", "app.yaml"), null)]) {
      expect(r.kode).toBe(0);
      expect(r.ut).toContain("::warning::could not");
    }
  });
});
