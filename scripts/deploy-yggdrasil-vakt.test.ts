// Vaktene i deploy-yggdrasil.yml og nais/yggdrasil/app.yaml: vars-sjekken
// kjøres slik den står i arbeidsflyten, jobben har en tidsgrense, og
// app.yaml gir en streng i YGGDRASIL_REF også når SHA-en bare har sifre.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { stegKropp } from "./arbeidsflyt-steg.ts";

const rot = path.join(import.meta.dir, "..");
const les = (...del: string[]) => readFileSync(path.join(rot, ...del), "utf8");
const ygg = les(".github", "workflows", "deploy-yggdrasil.yml");
const muninn = les(".github", "workflows", "deploy.yml");
const VARS = JSON.parse(les("nais", "yggdrasil", "vars.json")) as Record<string, string>;

const tmp = mkdtempSync(path.join(tmpdir(), "deploy-yggdrasil-vakt-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const VARS_STEG = "The vars have a usable shape";
const varsKropp = stegKropp(ygg, VARS_STEG);
let n = 0;
function varsSjekk(vars: Record<string, unknown>) {
  const dir = path.join(tmp, String(++n));
  mkdirSync(path.join(dir, "deploy", "nais", "yggdrasil"), { recursive: true });
  writeFileSync(path.join(dir, "deploy", "nais", "yggdrasil", "vars.json"), JSON.stringify(vars));
  writeFileSync(path.join(dir, "steg.sh"), varsKropp!);
  const genv = path.join(dir, "github-env");
  writeFileSync(genv, "");
  // Som Actions kjører et steg uten `shell:`: `bash -e {0}`.
  const r = Bun.spawnSync(["bash", "-e", path.join(dir, "steg.sh")], {
    cwd: dir,
    env: { PATH: process.env.PATH!, GITHUB_ENV: genv },
  });
  return { kode: r.exitCode, ut: r.stdout.toString() + r.stderr.toString(), env: readFileSync(genv, "utf8") };
}

/** jq-filteret som avgjør hvilke nøkler som er ubrukelige, uten nøkkellista. */
function formfilter(kropp: string) {
  return kropp.slice(kropp.indexOf("| map(select("), kropp.indexOf('| join(", ")'));
}

describe.skipIf(!Bun.which("jq"))("deploy-yggdrasil.yml: vars-sjekken", () => {
  test("den innsjekkede vars.json består og gir TEAM", () => {
    const r = varsSjekk(VARS);
    expect(r.kode).toBe(0);
    expect(r.env).toBe("TEAM=teammelosys\n");
  });

  test.each(["team", "app_name", "namespace", "db_name", "db_tier"])('strengen "null" i %s stopper', (nøkkel) => {
    const r = varsSjekk({ ...VARS, [nøkkel]: "null" });
    expect(r.kode).toBe(1);
    expect(r.ut).toContain(`::error::not a usable value in nais/yggdrasil/vars.json: ${nøkkel} `);
    expect(r.env).toBe("");
  });

  // deploy.yml bærer historikken til denne vakten; kopien skal bare skille seg
  // i nøklene og fila den leser.
  test("formfilteret er det samme som i deploy.yml", () => {
    const fra = stegKropp(muninn, "Derive the Vertex base URL, assign it into the bot folder")!;
    expect(formfilter(fra)).toContain('$doc[.] == "null"');
    expect(formfilter(varsKropp!)).toBe(formfilter(fra));
  });
});

describe("deploy-yggdrasil.yml: tidsgrenser", () => {
  const jobb = (Bun.YAML.parse(ygg) as { jobs: Record<string, Record<string, unknown>> }).jobs["build-and-deploy"]!;

  test("jobben har en tidsgrense over 0 og under Actions' 360 minutter", () => {
    expect(Number.isInteger(jobb["timeout-minutes"])).toBe(true);
    expect(jobb["timeout-minutes"] as number).toBeGreaterThan(0);
    expect(jobb["timeout-minutes"] as number).toBeLessThan(360);
  });

  // Første indeksering holder poden uklar i minutter, og nais/deploy venter
  // bare 10 min uten TIMEOUT. Jobben må rekke bygg og sjekker (inntil 19 min
  // i deploy.yml), Trivys 15 min og hele TIMEOUT.
  test("deploy-steget har en TIMEOUT over 10 min, og jobben rekker den", () => {
    const steg = (jobb.steps as { name?: string; env?: Record<string, unknown> }[]).find((s) => s.name === "Deploy to nais")!;
    const m = /^([0-9]+)m$/.exec(String(steg.env?.TIMEOUT));
    expect(m).not.toBeNull();
    const minutter = Number(m![1]);
    expect(minutter).toBeGreaterThan(10);
    expect(jobb["timeout-minutes"] as number).toBeGreaterThanOrEqual(19 + 15 + minutter);
  });

  test("git-klonen i bildesjekken avbrytes når overføringen står", () => {
    const kropp = stegKropp(ygg, "rg, the embedding model and git work in the image")!;
    const klone = kropp.slice(0, kropp.indexOf('"clone"'));
    const sisteDocker = klone.slice(klone.lastIndexOf("docker run"));
    // Begge må være positive heltall: 0 eller tom verdi slår grensen av.
    for (const nøkkel of ["GIT_HTTP_LOW_SPEED_LIMIT", "GIT_HTTP_LOW_SPEED_TIME"]) {
      const verdi = new RegExp(`-e ${nøkkel}=(\\S*)`).exec(sisteDocker)?.[1];
      expect({ nøkkel, verdi }).toEqual({ nøkkel, verdi: expect.stringMatching(/^[1-9][0-9]*$/) });
    }
    // git arver containerens miljø bare når spawn ikke får sitt eget `env`.
    const spawn = /Bun\.spawnSync\(\["git", \.\.\.args\]([^;]*)\);/.exec(sisteDocker)?.[1];
    expect(spawn).toBeDefined();
    expect(spawn).not.toMatch(/\benv\b/);
  });
});

// nais/deploy fyller inn `{{ nøkkel }}` før manifestet tolkes som YAML.
describe("nais/yggdrasil/app.yaml: env-verdiene er strenger", () => {
  const mal = les("nais", "yggdrasil", "app.yaml");
  const fyll = (ref: string) =>
    mal.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => {
      const verdi = { ...VARS, image: "europe-north1-docker.pkg.dev/x/teammelosys/y@sha256:abc", yggdrasil_ref: ref }[k];
      if (verdi === undefined) throw new Error(`ukjent variabel i app.yaml: ${k}`);
      return verdi;
    });

  test.each([
    ["bare sifre", "1234567890123456789012345678901234567890"],
    ["sifre med én e", "1234567890123456789012345678901234567e89"],
    ["vanlig SHA", "55a68da0123456789abcdef0123456789abcdef0"],
  ])("YGGDRASIL_REF med %s", (_, ref) => {
    const app = Bun.YAML.parse(fyll(ref)) as { spec: { env: { name: string; value: unknown }[] } };
    for (const e of app.spec.env) expect({ navn: e.name, type: typeof e.value }).toEqual({ navn: e.name, type: "string" });
    expect(app.spec.env.find((e) => e.name === "YGGDRASIL_REF")?.value).toBe(ref);
  });
});
