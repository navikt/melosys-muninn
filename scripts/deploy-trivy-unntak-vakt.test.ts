// Kjører skallkoden fra steget «Scan the pushed image; stop on Critical and
// fixable High» i deploy.yml og deploy-yggdrasil.yml, fra vurderingen til
// siste linje, mot syntetiske trivy-rapporter og unntakslister. Hver
// arbeidsflyt leser sin egen liste. Steget kaller build/trivy-vurdering.jq,
// så både skallet og jq-programmet testes slik de står. «I dag» settes med en
// falsk `date` først i PATH.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const rot = path.join(import.meta.dir, "..");
const slutt = 'echo "no Critical and no fixable High in $IMG"';
function utdragFra(arbeidsflyt: string) {
  const yml = readFileSync(path.join(rot, ".github", "workflows", arbeidsflyt), "utf8");
  const steg = yml.slice(yml.indexOf("- name: Scan the pushed image; stop on Critical and fixable High"));
  return steg.slice(steg.indexOf("EVAL=$(jq"), steg.indexOf(slutt) + slutt.length);
}
// `baseHarFiksene`: true når bildets base er flyttet til en DHI-utgave med
// fiksene. Da skal lista være tom. Bildene flyttes hver for seg.
const ARBEIDSFLYTER = [
  { arbeidsflyt: "deploy.yml", listenavn: "trivy-unntak.json", baseHarFiksene: false },
  { arbeidsflyt: "deploy-yggdrasil.yml", listenavn: "trivy-unntak-yggdrasil.json", baseHarFiksene: false },
  { arbeidsflyt: "deploy-jira-sok.yml", listenavn: "trivy-unntak-jira-sok.json", baseHarFiksene: false },
].map((a) => {
  const utdrag = utdragFra(a.arbeidsflyt);
  return { ...a, utdrag, skall: utdrag.replace(/^ {10}/gm, "") };
});

const tmp = mkdtempSync(path.join(tmpdir(), "deploy-trivy-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;

type Funn = { Severity: string; PkgName: string; VulnerabilityID: string; FixedVersion?: string };
const funn = (Severity: string, PkgName: string, VulnerabilityID: string, FixedVersion?: string): Funn => ({
  Severity,
  PkgName,
  VulnerabilityID,
  ...(FixedVersion === undefined ? {} : { FixedVersion }),
});
const rapport = (f: Funn[]) => ({
  Metadata: { OS: { Family: "debian" } },
  Results: [{ Target: "img (debian 13.7)", Vulnerabilities: f.map((v) => ({ InstalledVersion: "1.0", ...v })) }],
});

const FIKS = "3.5.10-1~deb13u1";
const PAKKER = ["openssl", "libssl3t64", "openssl-provider-legacy"];
const CVER = ["CVE-2026-107494", "CVE-2026-124709"];
// Kjøringen 47784280427s seks blokkerende funn, pluss de to uten fiks.
const KJØRINGEN = [
  ...PAKKER.flatMap((p) => CVER.map((c) => funn("HIGH", p, c, FIKS))),
  funn("HIGH", "libacl1", "CVE-2026-54369"),
  funn("HIGH", "libsystemd0", "CVE-2026-16742", ""),
];
const oppføring = (cve: string, over: Record<string, unknown> = {}) => ({
  cve,
  packages: PAKKER,
  until: "2027-01-06",
  reason: "Not reachable at runtime; evidence in the PR.",
  ...over,
});
const LISTA = CVER.map((c) => oppføring(c));

type Arbeidsflyt = (typeof ARBEIDSFLYTER)[number];
function kjør(a: Arbeidsflyt, r: unknown, liste: unknown | null, idag = "2026-12-07", rå?: string) {
  const dir = path.join(tmp, String(n++));
  mkdirSync(path.join(dir, "deploy", "build"), { recursive: true });
  mkdirSync(path.join(dir, "bin"));
  mkdirSync(path.join(dir, "trivy"));
  copyFileSync(path.join(rot, "build", "trivy-vurdering.jq"), path.join(dir, "deploy", "build", "trivy-vurdering.jq"));
  if (rå !== undefined) writeFileSync(path.join(dir, "deploy", "build", a.listenavn), rå);
  else if (liste !== null) writeFileSync(path.join(dir, "deploy", "build", a.listenavn), JSON.stringify(liste));
  writeFileSync(path.join(dir, "trivy", "report.json"), JSON.stringify(r));
  writeFileSync(path.join(dir, "bin", "date"), `#!/bin/sh\necho '${idag}'\n`);
  chmodSync(path.join(dir, "bin", "date"), 0o755);
  const p = Bun.spawnSync(["bash", "--noprofile", "--norc", "-eo", "pipefail", "-c", a.skall], {
    cwd: dir,
    env: { PATH: `${path.join(dir, "bin")}:${process.env.PATH}`, DIR: path.join(dir, "trivy"), IMG: "img@sha256:x" },
  });
  const ut = p.stdout.toString() + p.stderr.toString();
  return { kode: p.exitCode, ut, godtatt: ut.split("\n").filter((l) => l.startsWith("accepted until ")) };
}

const harVerktøy = Bun.which("jq") && Bun.which("bash");

describe.skipIf(!harVerktøy).each(ARBEIDSFLYTER)("$arbeidsflyt: trivy-unntak", (a) => {
  test("utdraget finnes og kaller vurderingen med lista og dagens UTC-dato", () => {
    expect(a.utdrag.startsWith("EVAL=$(jq")).toBe(true);
    expect(a.skall).toContain(`--arg today "$(date -u +%F)" --slurpfile unntak deploy/build/${a.listenavn}`);
    expect(a.skall).toContain('-f deploy/build/trivy-vurdering.jq "$DIR/report.json"');
  });

  test("kjøringens seks funn med lista: ingen blokkerer, seks linjer om unntak", () => {
    const r = kjør(a, rapport(KJØRINGEN), LISTA);
    expect(r.kode).toBe(0);
    expect(r.godtatt).toHaveLength(6);
    expect(r.godtatt).toContain(`accepted until 2027-01-06: HIGH openssl 1.0 CVE-2026-107494 fixed in ${FIKS}`);
    expect(r.ut).toContain("no Critical and no fixable High in img@sha256:x");
  });

  test("siste dag i unntaket gjelder fortsatt", () => {
    const r = kjør(a, rapport(KJØRINGEN), LISTA, "2027-01-06");
    expect(r.kode).toBe(0);
    expect(r.godtatt).toHaveLength(6);
  });

  test("dagen etter until blokkerer alle seks", () => {
    const r = kjør(a, rapport(KJØRINGEN), LISTA, "2027-01-07");
    expect(r.kode).toBe(1);
    expect(r.godtatt).toHaveLength(0);
    expect(r.ut).toContain("::error::6 Critical or fixable High finding(s)");
  });

  test("en listet CVE på en pakke som ikke står i lista blokkerer", () => {
    const r = kjør(a, rapport([...KJØRINGEN, funn("HIGH", "libssl-dev", "CVE-2026-107494", FIKS)]), LISTA);
    expect(r.kode).toBe(1);
    expect(r.ut).toContain("::error::1 Critical or fixable High finding(s)");
  });

  test("en listet pakke med en CVE som ikke står i lista blokkerer", () => {
    const r = kjør(a, rapport([...KJØRINGEN, funn("HIGH", "openssl", "CVE-2026-999999", FIKS)]), LISTA);
    expect(r.kode).toBe(1);
    expect(r.ut).toContain("::error::1 Critical or fixable High finding(s)");
  });

  test("en Critical som ikke står i lista blokkerer, også uten fiks", () => {
    const r = kjør(a, rapport([...KJØRINGEN, funn("CRITICAL", "zlib1g", "CVE-2026-1")]), LISTA);
    expect(r.kode).toBe(1);
    expect(r.ut).toContain("::error::1 Critical or fixable High finding(s)");
  });

  test("en listet CVE og pakke rangert Critical blokkerer, med fiks", () => {
    const r = kjør(a, rapport([...KJØRINGEN, funn("CRITICAL", "openssl", CVER[0]!, FIKS)]), LISTA);
    expect(r.kode).toBe(1);
    expect(r.godtatt).toHaveLength(6);
    expect(r.ut).toContain("::error::1 Critical or fixable High finding(s)");
  });

  test("en listet CVE og pakke rangert Critical blokkerer, uten fiks", () => {
    const r = kjør(a, rapport([...KJØRINGEN, funn("CRITICAL", "openssl", CVER[0]!)]), LISTA);
    expect(r.kode).toBe(1);
    expect(r.godtatt).toHaveLength(6);
    expect(r.ut).toContain("::error::1 Critical or fixable High finding(s)");
  });

  test("en High uten fiks blokkerer ikke, og en tom liste unntar ingenting", () => {
    expect(kjør(a, rapport([funn("HIGH", "libacl1", "CVE-2026-54369")]), []).kode).toBe(0);
    const r = kjør(a, rapport(KJØRINGEN), []);
    expect(r.kode).toBe(1);
    expect(r.ut).toContain("::error::6 Critical or fixable High finding(s)");
  });

  test("en utløpt oppføring unntar ingenting mens en gyldig fortsatt gjør det", () => {
    const r = kjør(a, rapport(KJØRINGEN), [oppføring(CVER[0]!, { until: "2026-12-06" }), oppføring(CVER[1]!)]);
    expect(r.kode).toBe(1);
    expect(r.godtatt).toHaveLength(3);
    expect(r.ut).toContain("::error::3 Critical or fixable High finding(s)");
  });

  test("until nøyaktig 60 dager fram godtas", () => {
    expect(kjør(a, rapport(KJØRINGEN), CVER.map((c) => oppføring(c, { until: "2027-02-05" }))).kode).toBe(0);
  });

  test.each([
    ["mangler fila", null, undefined, "could not evaluate the trivy report against deploy/build/LISTA"],
    ["fila er ikke JSON", null, "[{", "could not evaluate the trivy report against deploy/build/LISTA"],
    ["fila er tom", null, "", "the list must be one JSON array"],
    ["fila er et objekt", { cve: CVER[0] }, undefined, "the list must be one JSON array"],
    ["fila har to JSON-verdier", null, `[] ${JSON.stringify(LISTA)}`, "the list must be one JSON array of entries"],
    ["oppføringen er ikke et objekt", ["CVE-2026-107494"], undefined, "entry 0 is not an object"],
    ["mangler cve", [oppføring(CVER[0]!, { cve: undefined })], undefined, "entry 0 has no cve id"],
    ["tom cve", [oppføring("  ")], undefined, "entry 0 has no cve id"],
    ["tom pakkeliste", [oppføring(CVER[0]!, { packages: [] })], undefined, "needs a non-empty list of package names"],
    ["pakkelista er en streng", [oppføring(CVER[0]!, { packages: "openssl" })], undefined, "needs a non-empty list of package names"],
    ["tomt pakkenavn", [oppføring(CVER[0]!, { packages: ["openssl", ""] })], undefined, "needs a non-empty list of package names"],
    ["until er ikke en dato", [oppføring(CVER[0]!, { until: "snart" })], undefined, 'until "snart" is not a YYYY-MM-DD date'],
    ["until er en dato som ikke finnes", [oppføring(CVER[0]!, { until: "2027-02-30" })], undefined, "is not a YYYY-MM-DD date"],
    ["until mangler", [oppføring(CVER[0]!, { until: undefined })], undefined, "until null is not a YYYY-MM-DD date"],
    ["until 61 dager fram", [oppføring(CVER[0]!, { until: "2027-02-06" })], undefined, "until 2027-02-06 is more than 60 days after 2026-12-07"],
    ["until 2099", [oppføring(CVER[0]!, { until: "2099-12-31" })], undefined, "is more than 60 days after"],
    ["mangler begrunnelse", [oppføring(CVER[0]!, { reason: undefined })], undefined, "entry 0 (CVE-2026-107494) has no reason"],
    ["tom begrunnelse", [oppføring(CVER[0]!, { reason: " " })], undefined, "has no reason"],
  ] as const)("feil i lista stopper: %s", (_navn, liste, rå, melding) => {
    const r = kjør(a, rapport(KJØRINGEN), liste, "2026-12-07", rå);
    expect(r.kode).toBe(1);
    expect(r.ut).toContain(melding.replace("LISTA", a.listenavn));
    expect(r.ut).toContain("::error::");
    expect(r.ut).not.toContain("could not read the evaluation");
    expect(r.godtatt).toHaveLength(0);
  });

  test("en feil i én oppføring stopper også når rapporten er ren", () => {
    const r = kjør(a, rapport([]), [oppføring(CVER[0]!, { until: "2099-12-31" })]);
    expect(r.kode).toBe(1);
    expect(r.ut).toContain(`::error::deploy/build/${a.listenavn}: entry 0 (CVE-2026-107494)`);
  });

  test("en dato som ikke kan leses fra `date` stopper", () => {
    const r = kjør(a, rapport(KJØRINGEN), LISTA, "");
    expect(r.kode).toBe(1);
    expect(r.ut).toContain('today "" is not a YYYY-MM-DD date');
  });

  test("den innsjekkede lista er tom når basen har fiksene, ellers slipper den gjennom basens sju funn fra 2026-12-19 til og med 2027-02-17", () => {
    const liste = JSON.parse(readFileSync(path.join(rot, "build", a.listenavn), "utf8"));
    if (a.baseHarFiksene) {
      expect(liste).toEqual([]);
      return;
    }
    const libc = funn("HIGH", "libc6", "CVE-2026-136270", "2.41-12+deb13u6");
    const alle = rapport([...KJØRINGEN, libc]);
    // 2027-01-07 er dagen etter at de første unntakene gikk ut.
    for (const idag of ["2026-12-19", "2027-01-07", "2027-02-17"]) {
      const r = kjør(a, alle, liste, idag);
      expect(r.kode).toBe(0);
      expect(r.godtatt).toHaveLength(7);
    }
    const etter = kjør(a, alle, liste, "2027-02-18");
    expect(etter.kode).toBe(1);
    expect(etter.ut).toContain("::error::7 Critical or fixable High finding(s)");
  });
});

// Steget er kopiert til de to andre deployene. En kopi skal bare skille seg i
// hvilken liste den leser, så en retting i ett steg må gjøres i alle.
// Hele steget sammenlignes, alle nøkler: `run`, `env` (IMG) og også nøkler som
// slår porten av uten å røre skallet, som `if` og `continue-on-error`.
const SKANNESTEG = "Scan the pushed image; stop on Critical and fixable High";
describe("trivy-steget i de andre deployene", () => {
  test("er deploy.yml-steget med sin egen liste", () => {
    const [muninn, ...andre] = ARBEIDSFLYTER.map((a) => {
      const yml = readFileSync(path.join(rot, ".github", "workflows", a.arbeidsflyt), "utf8");
      const jobb = (Bun.YAML.parse(yml) as { jobs: Record<string, { steps: { name?: string }[] }> }).jobs["build-and-deploy"]!;
      const steg = jobb.steps.filter((s) => s.name === SKANNESTEG);
      expect(steg).toHaveLength(1);
      return { ...a, steg: steg[0] as Record<string, unknown> };
    });
    expect(String(muninn!.steg.run)).toContain("--scanners vuln");
    expect(String(muninn!.steg.run)).toContain("the trivy report is empty or detected no OS");
    expect(muninn!.steg.env).toEqual({ IMG: "${{ steps.docker-push.outputs.image }}" });
    expect(andre).toHaveLength(2);
    for (const a of andre) {
      expect(JSON.parse(JSON.stringify(a.steg).replaceAll(a.listenavn, muninn!.listenavn))).toEqual(muninn!.steg);
    }
  });
});
