// Jira-søket ut i prod: hva imaget har med seg, hvem som når appen og hva den
// når, at skript og app bruker samme bøtte, og at bare main blir deployet.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { JIRA_BØTTE } from "../build/jira-fil.ts";
import { stegKropp } from "./arbeidsflyt-steg.ts";
import { fyllMal } from "./nais-mal.ts";

const rot = path.join(import.meta.dir, "..");
const les = (fil: string) => readFileSync(path.join(rot, fil), "utf8");
const FLYT = les(".github/workflows/deploy-jira-sok.yml");
const flyt = Bun.YAML.parse(FLYT) as {
  on: Record<string, unknown>;
  jobs: Record<string, { "timeout-minutes": number; steps: { name: string; uses?: string; run?: string; with?: Record<string, string>; env?: Record<string, string>; if?: string; "continue-on-error"?: boolean }[] }>;
};
const steg = flyt.jobs["build-and-deploy"]!.steps;
const VARS = JSON.parse(les("nais/jira-sok/vars.json")) as Record<string, string>;
const DOCKERFILE = les("build/Dockerfile.jira-sok");
const app = (ref: string) =>
  Bun.YAML.parse(fyllMal(les("nais/jira-sok/app.yaml"), { ...VARS, image: "x@sha256:abc", jira_sok_ref: ref })) as {
    spec: {
      ingresses?: unknown;
      azure?: unknown;
      accessPolicy: { inbound: { rules: unknown[] }; outbound: Record<string, unknown> };
      gcp: Record<string, unknown> & { buckets: Record<string, unknown>[] };
      env: { name: string; value: unknown }[];
      envFrom?: unknown;
    };
  };

const tmp = mkdtempSync(path.join(tmpdir(), "deploy-jira-sok-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;
function kjørSteg(navn: string, env: Record<string, string>, vars: Record<string, unknown> = VARS) {
  const dir = path.join(tmp, String(++n));
  mkdirSync(path.join(dir, "deploy/nais/jira-sok"), { recursive: true });
  writeFileSync(path.join(dir, "deploy/nais/jira-sok/vars.json"), JSON.stringify(vars));
  writeFileSync(path.join(dir, "steg.sh"), stegKropp(FLYT, navn)!);
  writeFileSync(path.join(dir, "env"), "");
  // Som Actions kjører et steg uten `shell:`.
  const r = Bun.spawnSync(["bash", "-e", "steg.sh"], { cwd: dir, env: { PATH: process.env.PATH!, GITHUB_ENV: path.join(dir, "env"), ...env } });
  return { kode: r.exitCode, ut: r.stdout.toString() + r.stderr.toString(), env: readFileSync(path.join(dir, "env"), "utf8") };
}

describe("imaget", () => {
  /** Filene appen laster, fra jira-sok.ts og utover. Typeimporter teller med, de må finnes når noen leser koden. */
  function importert(fil: string, sett = new Set<string>()): Set<string> {
    if (sett.has(fil)) return sett;
    sett.add(fil);
    for (const m of les(fil).matchAll(/(?:from|import)\s*\(?"(\.[^"]+)"/g)) importert(path.join(path.dirname(fil), m[1]!), sett);
    return sett;
  }

  test("har akkurat filene appen importerer", () => {
    const kopiert = [...DOCKERFILE.matchAll(/^COPY (.+) \/app\/(build|scripts)\/$/gm)].flatMap((m) => m[1]!.split(" ").map((f) => ({ f, til: m[2]! })));
    expect(DOCKERFILE.match(/^COPY /gm)).toHaveLength(2);
    expect(kopiert.map((k) => k.f).sort()).toEqual([...importert("build/jira-sok.ts")].sort());
    for (const k of kopiert) expect(path.dirname(k.f)).toBe(k.til);
  });

  test("appen har ingen avhengigheter utenfor Bun og repoet", () => {
    for (const f of importert("build/jira-sok.ts")) {
      for (const m of les(f).matchAll(/from "([^".][^"]*)"/g)) expect([f, m[1]]).toEqual([f, expect.stringMatching(/^node:/)]);
    }
  });

  test("bygger på samme utgave av basen som muninn, uten root eller annen bruker", () => {
    const base = /dhi-bun:([\w.-]+)@sha256:\w{64}/;
    const fra = DOCKERFILE.match(/^FROM .+$/gm)!;
    expect(fra).toHaveLength(1);
    expect(base.exec(fra[0]!)![0]).toBe(base.exec(les("build/Dockerfile.nais").match(/^FROM .+$/gm)!.at(-1)!)![0]);
    expect(DOCKERFILE).not.toMatch(/^USER /m);
  });
});

describe("nais/jira-sok/app.yaml", () => {
  const { spec } = app("a".repeat(40));

  test("bare muninn når appen, og appen når bare Google Cloud Storage", () => {
    expect(spec.accessPolicy).toEqual({
      inbound: { rules: [{ application: "melosys-muninn" }] },
      outbound: { external: [{ host: "storage.googleapis.com" }] },
    });
    expect([spec.ingresses, spec.azure, spec.envFrom]).toEqual([undefined, undefined, undefined]);
  });

  test("bøtta er lukket, og er den skriptet laster opp til", () => {
    expect(spec.gcp).toEqual({ buckets: [{ name: JIRA_BØTTE, cascadingDelete: false, publicAccessPrevention: true }] });
    const env = Object.fromEntries(spec.env.map((e) => [e.name, e.value]));
    expect(env.JIRA_SOK_BUCKET).toBe(JIRA_BØTTE);
    expect(env.JIRA_SOK_PROSJEKTNUMMER).toBe((JSON.parse(les("nais/vars.json")) as Record<string, string>).felles_wiki_project_number);
  });

  test("miljøet peker aldri på en lokal fil", () => {
    expect(spec.env.map((e) => e.name)).toEqual(["JIRA_SOK_BUCKET", "JIRA_SOK_PROSJEKTNUMMER", "JIRA_SOK_REF"]);
  });

  test.each([["bare sifre", "1234567890".repeat(4)], ["sifre med én e", `${"1234567890".repeat(3)}1234567e89`]])("env-verdiene er strenger når SHA-en er %s", (_, ref) => {
    for (const e of app(ref).spec.env) expect([e.name, typeof e.value]).toEqual([e.name, "string"]);
  });
});

describe("deploy-jira-sok.yml", () => {
  test("startes bare for hånd", () => {
    expect(Object.keys(flyt.on)).toEqual(["workflow_dispatch"]);
  });

  test("første steg stopper alt annet enn main", () => {
    expect(steg[0]!.name).toBe("Only main is deployed");
    expect(steg[0]!.env).toEqual({ REF: "${{ github.ref }}" });
    expect(kjørSteg("Only main is deployed", { REF: "refs/heads/main" }).kode).toBe(0);
    for (const ref of ["refs/heads/jira", "refs/tags/main", "refs/heads/main2", ""]) expect([ref, kjørSteg("Only main is deployed", { REF: ref }).kode]).toEqual([ref, 1]);
  });

  test("hvert steg må gå bra, bortsett fra opplastingen av skannerapporten", () => {
    const { "timeout-minutes": tid } = flyt.jobs["build-and-deploy"]!;
    expect(tid).toBeGreaterThanOrEqual(15 + 10 + 10);
    expect(steg.filter((s) => s.if !== undefined || s["continue-on-error"] !== undefined).map((s) => s.name)).toEqual(["Keep the scan report"]);
  });

  test("alle sjekkene og deployen bruker digesten som ble bygget", () => {
    const IMG = "${{ steps.docker-push.outputs.image }}";
    const bygg = steg.findIndex((s) => s.uses?.startsWith("nais/docker-build-push@"));
    expect(steg[bygg]!.with).toMatchObject({ dockerfile: "deploy/build/Dockerfile.jira-sok", docker_context: "./deploy", image_suffix: "jira-sok" });
    const etter = steg.slice(bygg + 1).filter((s) => s.name !== "Keep the scan report");
    expect(etter.map((s) => s.name)).toEqual([
      "Pull the pushed image by digest",
      "The image carries no shell or curl",
      "The app user cannot write under /app",
      "The server answers in the image",
      "Scan the pushed image; stop on Critical and fixable High",
      "Deploy to nais",
    ]);
    for (const s of etter) expect([s.name, s.env!.IMG ?? s.env!.IMAGE]).toEqual([s.name, IMG]);
    expect(etter[3]!.run).toBe('deploy/scripts/jira-sok-bildesjekk.sh "$IMG"');
  });

  // deploy-yggdrasil.yml har de samme tre stegene. En retting må gjøres i begge.
  test.each(["Pull the pushed image by digest", "The image carries no shell or curl", "The app user cannot write under /app"])("«%s» er likt i deploy-yggdrasil.yml", (navn) => {
    const ygg = les(".github/workflows/deploy-yggdrasil.yml");
    expect(stegKropp(FLYT, navn)).toBeTruthy();
    expect(stegKropp(FLYT, navn)).toBe(stegKropp(ygg, navn)!);
  });

  test.skipIf(!Bun.which("jq"))("vars-sjekken godtar vars.json og stopper en ubrukelig verdi", () => {
    const navn = "The vars have a usable shape";
    expect(kjørSteg(navn, {})).toMatchObject({ kode: 0, env: "TEAM=teammelosys\n" });
    for (const nøkkel of ["app_name", "namespace", "team", "jira_bucket", "project_number"]) {
      for (const verdi of ["null", "", "Stor", undefined]) {
        const r = kjørSteg(navn, {}, { ...VARS, [nøkkel]: verdi });
        expect([nøkkel, verdi, r.kode]).toEqual([nøkkel, verdi, 1]);
        expect(r.ut).toContain(nøkkel);
      }
    }
  });
});
