// Kjører skallkoden i trivy-vakt.yml slik den står, steg for steg, mot
// syntetiske deploylogger, trivy-rapporter og unntakslister. `gh`, `docker` og
// `date` er falske og ligger først i PATH; den falske `gh` skriver ned kallene.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { stegKropp } from "./arbeidsflyt-steg.ts";

const rot = path.join(import.meta.dir, "..");
const les = (...del: string[]) => readFileSync(path.join(rot, ...del), "utf8");
const yml = les(".github", "workflows", "trivy-vakt.yml");
const deployYml = les(".github", "workflows", "deploy.yml");
type Steg = { name?: string; uses?: string; run?: string; with?: Record<string, unknown> };
type Flyt = {
  on: Record<string, unknown>;
  permissions: Record<string, string>;
  concurrency: Record<string, unknown>;
  defaults: { run: { shell: string } };
  env: Record<string, string>;
  jobs: Record<string, { permissions: Record<string, string>; strategy: { matrix: { include: Record<string, string>[] } }; steps: Steg[] }>;
};
const flyt = Bun.YAML.parse(yml) as Flyt;
const jobb = flyt.jobs.skann!;

const BILDE = "Find the deployed image";
const SKANN = "Scan the deployed image";
const VURDER = "Evaluate the report";
const ISSUE = "Open, update or close the issue";

const tmp = mkdtempSync(path.join(tmpdir(), "trivy-vakt-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;

const GH = `#!/bin/bash
if [ -n "\${GH_FEIL:-}" ] && [[ "$*" == *"$GH_FEIL"* ]]; then echo "gh: feil" >&2; exit 1; fi
case "$1 $2" in
  "run view")
    f="$FALSK/deploy.log"
    [ "$4" = --attempt ] && [ -e "$FALSK/logg-$3-$5" ] && f="$FALSK/logg-$3-$5"
    cat "$f"; exit 0 ;;
esac
case "$*" in
  "api repos/navikt/x/actions/runs/"*)
    f="$FALSK/api-$(sed -E 's|^api repos/navikt/x/actions/runs/||; s|[?]per_page=100$||; s|/|-|g' <<< "$*")"
    [ -e "$f" ] || { echo "gh: 404 $*" >&2; exit 1; }
    cat "$f"; exit 0 ;;
  "api repos/navikt/x/actions/workflows/deploy.yml/runs?per_page=100") cat "$FALSK/runs.json"; exit 0 ;;
  "api --paginate repos/navikt/x/issues?state=open&per_page=100") cat "$FALSK/issues.json"; exit 0 ;;
esac
printf '%s\\n' "$*" >> "$FALSK/kall"
while [ $# -gt 0 ]; do [ "$1" = --body-file ] && cp "$2" "$FALSK/body.md"; shift; done
exit 0
`;
const DOCKER = `#!/bin/bash
printf '%s\\n' "$*" >> "$FALSK/docker"
[ -n "\${DOCKER_FEIL:-}" ] && [[ "$*" == *"$DOCKER_FEIL"* ]] && exit 1
[[ "$*" == *"version --format json"* ]] && echo '{"Version":"0.74.0","VulnerabilityDB":{"UpdatedAt":"2026-12-19"}}'
exit 0
`;

const SIFFER = "878cd5fa0c4e5927a688f5b5de0a119ca90d454bbb4094e7f6a05e226adb3e24";
const IMG = `reg.example/team/melosys-muninn:2026.12.18-13.24-abc@sha256:${SIFFER}`;

function arena(idag = "2026-12-21") {
  const dir = path.join(tmp, String(n++));
  const falsk = path.join(dir, "falsk");
  for (const d of ["bin", "falsk", "runner/trivy", "deploy/build"]) mkdirSync(path.join(dir, d), { recursive: true });
  for (const [navn, kropp] of [["gh", GH], ["docker", DOCKER], ["date", `#!/bin/sh\necho '${idag}'\n`]] as const) {
    writeFileSync(path.join(dir, "bin", navn), kropp);
    chmodSync(path.join(dir, "bin", navn), 0o755);
  }
  copyFileSync(path.join(rot, "build", "trivy-vurdering.jq"), path.join(dir, "deploy/build/trivy-vurdering.jq"));
  const lesFil = (f: string) => (existsSync(path.join(falsk, f)) ? readFileSync(path.join(falsk, f), "utf8") : "");
  return {
    skriv: (f: string, innhold: unknown) =>
      writeFileSync(path.join(dir, f), typeof innhold === "string" ? innhold : JSON.stringify(innhold)),
    les: (f: string) => readFileSync(path.join(dir, f), "utf8"),
    finnes: (f: string) => existsSync(path.join(dir, f)),
    kall: () => lesFil("kall").split("\n").filter(Boolean),
    docker: () => lesFil("docker"),
    body: () => lesFil("body.md"),
    output: () => lesFil("output"),
    kjør(steg: string, env: Record<string, string> = {}) {
      const p = Bun.spawnSync(["bash", "--noprofile", "--norc", "-eo", "pipefail", "-c", stegKropp(yml, steg)!], {
        cwd: dir,
        env: {
          PATH: `${path.join(dir, "bin")}:${process.env.PATH}`,
          FALSK: falsk,
          RUNNER_TEMP: path.join(dir, "runner"),
          GITHUB_OUTPUT: path.join(falsk, "output"),
          GITHUB_SERVER_URL: "https://github.com",
          GH_REPO: "navikt/x",
          GH_TOKEN: "falsk",
          RUN_URL: "https://github.com/navikt/x/actions/runs/99",
          APP: "melosys-muninn",
          UNNTAK: "build/trivy-unntak.json",
          DEPLOY_WORKFLOW: "deploy.yml",
          IMAGE_NAME: "melosys-muninn",
          TRIVY_IMAGE: flyt.env.TRIVY_IMAGE!,
          IMG,
          DEPLOY_URL: "https://github.com/navikt/x/actions/runs/7",
          ...env,
        },
      });
      return { kode: p.exitCode, ut: p.stdout.toString() + p.stderr.toString() };
    },
  };
}

type Funn = { Severity: string; PkgName: string; VulnerabilityID: string; FixedVersion?: string };
const funn = (Severity: string, PkgName: string, VulnerabilityID: string, FixedVersion?: string): Funn => ({
  Severity,
  PkgName,
  VulnerabilityID,
  ...(FixedVersion === undefined ? {} : { FixedVersion }),
});
const rapport = (f: Funn[], versjon = "1.0") => ({
  Metadata: { OS: { Family: "debian" } },
  Results: [{ Target: "img", Vulnerabilities: f.map((v) => ({ InstalledVersion: versjon, ...v })) }],
});
const oppføring = (until: string, cve = "CVE-2026-1001") => ({ cve, packages: ["openssl", "libssl3t64"], until, reason: "Nås ikke." });
const UTEN_FIKS = funn("HIGH", "libacl1", "CVE-2026-54369");
const UNNTATT = funn("HIGH", "openssl", "CVE-2026-1001", "3.5.10");
const NY = funn("HIGH", "libnyhet", "CVE-2026-2002", "2.0");
const KRITISK = funn("CRITICAL", "zlib1g", "CVE-2026-3003");
const BOT = { login: "github-actions[bot]" };
const åpen = (body: string, over: Record<string, unknown> = {}) => ({ number: 50, user: BOT, body, ...over });

/** Vurder-steget og, når det gikk bra, issue-steget. Et sikkert bilde, om ikke `a` sier noe annet. */
function vakt(r: unknown, liste: unknown, issues: unknown = [], idag?: string, env: Record<string, string> = {}, a = arena(idag)) {
  if (!a.finnes("runner/usikker.md")) a.skriv("runner/usikker.md", "");
  a.skriv("runner/trivy/report.json", r);
  a.skriv("deploy/build/trivy-unntak.json", liste);
  // To JSON-verdier etter hverandre: slik gir `gh api --paginate` to sider.
  a.skriv("falsk/issues.json", `${JSON.stringify(issues)}\n[]`);
  const v = a.kjør(VURDER, env);
  if (v.kode !== 0) return { ...v, steg: VURDER, kall: a.kall(), body: a.body() };
  const i = a.kjør(ISSUE, env);
  return { kode: i.kode, ut: v.ut + i.ut, steg: ISSUE, kall: a.kall(), body: a.body() };
}

const harVerktøy = Bun.which("jq") && Bun.which("bash") && Bun.which("sha256sum");

describe.skipIf(!harVerktøy)("trivy-vakt.yml: vurdering og issue", () => {
  test("ren skanning uten åpen issue skriver ingenting", () => {
    const r = vakt(rapport([UTEN_FIKS, UNNTATT]), [oppføring("2027-02-01")]);
    expect(r.kode).toBe(0);
    expect(r.ut).toContain("accepted until 2027-02-01: HIGH openssl");
    expect(r.ut).toContain("melosys-muninn: nothing to report");
    expect(r.kall).toEqual([]);
  });

  test("nytt blokkerende funn åpner én issue som bare sier at det finnes funn, og hvor de står", () => {
    const r = vakt(rapport([UTEN_FIKS, NY, KRITISK]), []);
    expect(r.kode).toBe(0);
    expect(r.ut).toContain("blocking: HIGH libnyhet 1.0 CVE-2026-2002 fixed in 2.0");
    expect(r.ut).toContain("blocking: CRITICAL zlib1g 1.0 CVE-2026-3003 no fix");
    expect(r.ut).not.toContain("blocking: HIGH libacl1");
    expect(r.kall).toHaveLength(1);
    expect(r.kall[0]).toStartWith("issue create --title TEK Trivy-vakt: melosys-muninn ");
    expect(r.body).toStartWith("<!-- trivy-vakt:melosys-muninn -->\n<!-- funn:");
    expect(r.body).toContain("**Blokkerende funn.**");
    expect(r.body).toContain("«blocking:» i [loggen](https://github.com/navikt/x/actions/runs/99)");
    expect(r.body).toContain("[denne deployen](https://github.com/navikt/x/actions/runs/7)");
    // Det alle kan lese: ingen navn, alvorlighetsgrad, antall eller digest.
    const synlig = r.body.split("\n").slice(2).join("\n"); // etter merket og funnsummen
    expect(synlig + r.kall.join("\n")).not.toMatch(/libnyhet|zlib1g|CVE-\d|Critical|High|sha256|[0-9a-f]{64}/);
    expect(synlig.replace(/\(https:\S+\)/g, "")).not.toMatch(/\d/);
    expect(r.ut.split("\n").filter((l) => l.startsWith("::"))).toEqual([expect.not.stringMatching(/\b\d\b/)]);
  });

  test.each([
    ["2027-01-04", 1], // 14 dager etter 2026-12-21
    ["2027-01-05", 0],
    ["2026-12-21", 1], // gjelder fortsatt i dag
  ])("unntak til og med %s gir %i issue", (until, antall) => {
    const r = vakt(rapport([UTEN_FIKS]), [oppføring(until)]);
    expect(r.kode).toBe(0);
    expect(r.kall).toHaveLength(antall);
    if (antall) {
      expect(r.body).toContain(`CVE-2026-1001 (openssl, libssl3t64), gjelder til og med ${until}`);
      expect(r.body).toContain("går ut innen 14 dager");
      expect(r.body).not.toContain("har gått ut");
      expect(r.body).not.toContain("Blokkerende funn");
    }
  });

  test("et utløpt unntak har gått ut, og deployer med funnet avvises", () => {
    const r = vakt(rapport([UNNTATT]), [oppføring("2026-12-20"), oppføring("2026-12-28", "CVE-2026-1009")]);
    expect(r.body).toContain("**Blokkerende funn.**");
    const linjer = r.body.split("\n");
    const utløpt = linjer.findIndex((l) => l.startsWith("- **Unntak i `build/trivy-unntak.json` som har gått ut.**"));
    expect(linjer[utløpt]).toContain("Deploy-porten avviser nå bilder med disse funnene.");
    expect(linjer[utløpt + 1]).toBe("  - CVE-2026-1001 (openssl, libssl3t64), gikk ut etter 2026-12-20");
    const snart = linjer.findIndex((l) => l.startsWith("- **Unntak i `build/trivy-unntak.json` som går ut innen 14 dager.**"));
    expect(linjer[snart + 1]).toBe("  - CVE-2026-1009 (openssl, libssl3t64), gjelder til og med 2026-12-28");
    expect(r.body.match(/^ {2}- /gm)).toHaveLength(2);
    expect(r.ut).toContain("exception expired after 2026-12-20: CVE-2026-1001");
    expect(r.ut).toContain("exception ends 2026-12-28: CVE-2026-1009");
  });

  test("når et meldt unntak går ut, får issuen en kommentar", () => {
    const før = vakt(rapport([]), [oppføring("2026-12-28")]);
    expect(vakt(rapport([]), [oppføring("2026-12-28")], [åpen(før.body)], "2026-12-28").kall).toHaveLength(1);
    const etter = vakt(rapport([]), [oppføring("2026-12-28")], [åpen(før.body)], "2026-12-29");
    expect(etter.kall.map((k) => k.slice(0, 16))).toEqual(["issue comment 50", "issue edit 50 --"]);
  });

  test("åpen issue med samme funn oppdateres uten kommentar, også når versjonen er en annen", () => {
    const første = vakt(rapport([NY]), []).body;
    const r = vakt(rapport([NY], "1.1"), [], [åpen("noe annet", { number: 3 }), åpen(første)]);
    expect(r.kode).toBe(0);
    expect(r.kall).toHaveLength(1);
    expect(r.kall[0]).toStartWith("issue edit 50 --body-file ");
  });

  test("åpen issue med andre funn oppdateres og får én kommentar", () => {
    const r = vakt(rapport([NY, KRITISK]), [], [åpen(vakt(rapport([NY]), []).body)]);
    expect(r.kall).toHaveLength(2);
    expect(r.kall[0]).toStartWith("issue comment 50 --body Det issuen melder om, er endret");
    expect(r.kall[0]).not.toMatch(/Critical|High|\b[12]\b/);
    expect(r.kall[1]).toStartWith("issue edit 50 ");
  });

  test.each([
    ["et unntak som går ut snart", [oppføring("2026-12-28")], ""],
    ["et utløpt unntak", [oppføring("2026-12-20")], ""],
    ["et usikkert bilde", [], "  - [Denne kjøringen](https://github.com/navikt/x/actions/runs/9/attempts/1) er ikke ferdig.\n"],
  ])("samme funn, men nå også %s: én kommentar", (_navn, liste, usikker) => {
    const a = arena();
    a.skriv("runner/usikker.md", usikker);
    const r = vakt(rapport([NY]), liste, [åpen(vakt(rapport([NY]), []).body)], undefined, {}, a);
    expect(r.kall.filter((k) => k.startsWith("issue comment 50 "))).toHaveLength(1);
  });

  test.each([["issue comment"], ["issue edit"]])("feiler «%s», varsler neste kjøring, og kjøringen etter den tier", (GH_FEIL) => {
    const gammel = vakt(rapport([NY]), []).body;
    const nå = rapport([NY, KRITISK]);
    const feilet = vakt(nå, [], [åpen(gammel)], undefined, { GH_FEIL });
    expect(feilet.kode).not.toBe(0);
    const neste = vakt(nå, [], [åpen(feilet.body || gammel)]);
    expect(neste.kall.filter((k) => k.startsWith("issue comment 50 "))).toHaveLength(1);
    const etter = vakt(nå, [], [åpen(neste.body)]);
    expect(etter.kall.filter((k) => k.startsWith("issue comment "))).toEqual([]);
  });

  test("ren skanning lukker den åpne issuen", () => {
    const r = vakt(rapport([UTEN_FIKS]), [], [åpen(vakt(rapport([NY]), []).body)]);
    expect(r.kode).toBe(0);
    expect(r.kall).toHaveLength(1);
    expect(r.kall[0]).toStartWith("issue close 50 --comment ");
  });

  test.each([
    ["en annen bruker", { user: { login: "noen" } }],
    ["en pull request", { pull_request: {} }],
    ["den andre appen", { body: "<!-- trivy-vakt:melosys-yggdrasil -->" }],
    ["tom tekst", { body: null }],
  ])("en issue fra %s blir ikke rørt", (_navn, over) => {
    const r = vakt(rapport([NY]), [], [åpen("<!-- trivy-vakt:melosys-muninn -->", over)]);
    expect(r.kall).toHaveLength(1);
    expect(r.kall[0]).toStartWith("issue create ");
  });

  const IKKE_LEST = "the trivy report is empty or detected no OS";
  test.each([
    ["tom fil", "", IKKE_LEST],
    ["tomt objekt", {}, IKKE_LEST],
    ["uten OS", { Results: rapport([]).Results }, IKKE_LEST],
    ["uten Results", { Metadata: { OS: { Family: "debian" } }, Results: [] }, IKKE_LEST],
    ["ikke JSON", "feil", IKKE_LEST],
  ])("rapport som ikke kan brukes stopper og lukker ingenting: %s", (_navn, r0, melding) => {
    const r = vakt(r0, [], [åpen(vakt(rapport([NY]), []).body)]);
    expect(r.kode).not.toBe(0);
    expect(r.steg).toBe(VURDER);
    expect(r.ut).toContain(`::error::${melding}`);
    expect(r.kall).toEqual([]);
  });

  test.each([
    ["feil i en oppføring", [oppføring("snart")], "::error::build/trivy-unntak.json: entry 0 (CVE-2026-1001): until"],
    ["uten begrunnelse", [{ ...oppføring("2027-02-01"), reason: "" }], "::error::build/trivy-unntak.json is malformed"],
    ["ikke JSON", "[{", "::error::could not evaluate the trivy report against build/trivy-unntak.json"],
  ])("unntaksliste som ikke kan brukes stopper: %s", (_navn, liste, melding) => {
    const r = vakt(rapport([]), liste);
    expect(r.kode).not.toBe(0);
    expect(r.ut).toContain(melding);
    expect(r.kall).toEqual([]);
  });

  test("når de åpne issuene ikke kan leses, stopper steget uten å åpne en ny", () => {
    const r = vakt(rapport([NY]), [], [], undefined, { GH_FEIL: "issues?state=open" });
    expect(r.kode).toBe(1);
    expect(r.steg).toBe(ISSUE);
    expect(r.ut).toContain("::error::could not list the open issues");
    expect(r.kall).toEqual([]);
  });

  test("uten svar på om bildet er sikkert, stopper steget uten å lukke noe", () => {
    const a = arena();
    a.skriv("runner/trivy/eval.json", { blocked: [], blocking: 0 });
    a.skriv("runner/trivy/utloper.json", []);
    a.skriv("falsk/issues.json", [åpen(vakt(rapport([NY]), []).body)]);
    expect(a.kjør(ISSUE).kode).not.toBe(0);
    expect(a.kall()).toEqual([]);
  });

  test("når issuen ikke kan opprettes, blir steget rødt", () => {
    expect(vakt(rapport([NY]), [], [], undefined, { GH_FEIL: "issue create" }).kode).not.toBe(0);
  });
});

describe.skipIf(!harVerktøy)("trivy-vakt.yml: hvilket bilde er deployet", () => {
  const kjøring = (id: number, conclusion: string | null, run_started_at: string, run_attempt = 1) => ({
    id,
    run_attempt,
    conclusion,
    status: conclusion ? "completed" : "in_progress",
    run_started_at,
    html_url: `https://github.com/navikt/x/actions/runs/${id}`,
  });
  const linje = (ref: string) => `build-and-deploy\tUNKNOWN STEP\t2026-12-18T13:28:22.8102476Z   IMAGE: ${ref}\n`;
  /** `api` er svarene på runs/<id>/attempts/<n>[/jobs], med «-» for «/». */
  function finn(runs: unknown[], logg: string, env: Record<string, string> = {}, api: Record<string, unknown> = {}) {
    const a = arena();
    a.skriv("falsk/runs.json", { workflow_runs: runs });
    a.skriv("falsk/deploy.log", logg);
    for (const [navn, svar] of Object.entries(api)) a.skriv(`falsk/${navn}`, svar);
    const r = a.kjør(BILDE, env);
    return { ...r, a, output: a.output(), usikker: a.finnes("runner/usikker.md") ? a.les("runner/usikker.md") : "" };
  }
  const OK = [kjøring(7, "success", "2026-12-18T13:24:15Z")];
  const jobber = (conclusion: string | null) => ({ jobs: [{ steps: [{ name: "Build", conclusion: "success" }, { name: "Deploy to nais", conclusion }] }] });
  const url = (id: number, n: number) => `https://github.com/navikt/x/actions/runs/${id}/attempts/${n}`;
  const IMG2 = IMG.replace("878c", "1111");

  test("samme digest to ganger i loggen gir ett bilde", () => {
    const r = finn(OK, linje(IMG) + "  TRIVY_IMAGE: aquasec/trivy:0.74.0@sha256:" + "0".repeat(64) + "\n" + linje(IMG));
    expect(r.kode).toBe(0);
    expect(r.output).toBe(`image=${IMG}\ndeploy_url=${url(7, 1)}\n`);
    expect(r.ut).not.toContain("::warning::");
    expect(r.usikker).toBe("");
  });

  test("en eldre kjøring som er kjørt på nytt sist, er den deployede; en nyere som stoppet før deploy-steget, teller ikke", () => {
    const r = finn(
      [kjøring(9, "failure", "2026-12-19T09:00:00Z"), ...OK, kjøring(5, "success", "2026-12-19T08:00:00Z"), kjøring(4, "failure", "2026-12-01T08:00:00Z")],
      linje(IMG),
      {},
      { "api-9-attempts-1-jobs": jobber("skipped") },
    );
    expect(r.kode).toBe(0);
    expect(r.output).toContain(`deploy_url=${url(5, 1)}\n`);
    expect(r.usikker).toBe("");
    expect(r.ut).not.toContain("::warning::");
  });

  // Kjøringslista viser bare siste forsøk. Forsøk 1 av kjøring 9 satte IMG2 i drift.
  test.each([
    ["stoppet før deploy-steget", "failure", jobber("skipped"), false],
    ["stoppet i deploy-steget", "failure", jobber("failure"), true],
    ["er ikke ferdig", null, undefined, true],
  ])("en vellykket deploy kjørt på nytt, der siste forsøk %s: bildet fra forsøk 1 skannes", (_navn, resultat, jobs, usikker) => {
    const r = finn([kjøring(9, resultat, "2026-12-19T10:00:00Z", 3), ...OK], linje(IMG), {}, {
      "api-9-attempts-1": kjøring(9, "success", "2026-12-19T09:00:00Z", 1),
      "api-9-attempts-2": kjøring(9, "failure", "2026-12-19T09:30:00Z", 2),
      "api-9-attempts-2-jobs": jobber("skipped"),
      ...(jobs ? { "api-9-attempts-3-jobs": jobs } : {}),
      "logg-9-1": linje(IMG2),
    });
    expect(r.kode).toBe(0);
    expect(r.output).toBe(`image=${IMG2}\ndeploy_url=${url(9, 1)}\n`);
    expect(r.usikker.includes(url(9, 3))).toBe(usikker);
    expect(r.usikker.split("\n").filter(Boolean)).toHaveLength(usikker ? 1 : 0);
  });

  test("en kjøring som feilet etter at deploy-steget gikk bra, er den deployede", () => {
    const r = finn([kjøring(9, "failure", "2026-12-19T09:00:00Z"), ...OK], linje(IMG), {}, {
      "api-9-attempts-1-jobs": jobber("success"),
      "logg-9-1": linje(IMG2),
    });
    expect(r.output).toBe(`image=${IMG2}\ndeploy_url=${url(9, 1)}\n`);
    expect(r.usikker).toBe("");
  });

  test.each([
    ["feilet i deploy-steget", "failure", jobber("failure"), "stoppet i «Deploy to nais» (failure)"],
    ["ble avbrutt i deploy-steget", "cancelled", jobber("cancelled"), "stoppet i «Deploy to nais» (cancelled)"],
    ["har ukjent deploy-steg", "failure", { jobs: [{ steps: [] }] }, "stoppet, og det går ikke å se om «Deploy to nais» kjørte"],
    ["mangler resultat på deploy-steget", "failure", jobber(null), "stoppet, og det går ikke å se om «Deploy to nais» kjørte"],
    ["er ikke ferdig", null, undefined, "er ikke ferdig"],
  ])("nyere kjøring som %s: issuen lukkes ikke, og sier at bildet er usikkert og hvorfor", (_navn, resultat, jobs, hvorfor) => {
    const { a, ...b } = finn([kjøring(9, resultat, "2026-12-19T09:00:00Z"), ...OK], linje(IMG), {}, jobs ? { "api-9-attempts-1-jobs": jobs } : {});
    expect(b.kode).toBe(0);
    expect(b.output).toContain(`image=${IMG}\n`);
    expect(b.ut.match(/::warning::/g)).toHaveLength(1);

    const gammel = vakt(rapport([NY]), []).body;
    const r = vakt(rapport([]), [], [åpen(gammel)], undefined, { DEPLOY_URL: url(7, 1) }, a);
    expect(r.kode).toBe(0);
    expect(r.kall.map((k) => k.split(" ").slice(0, 3).join(" "))).toEqual(["issue comment 50", "issue edit 50"]);
    expect(r.body).toContain("**Det er usikkert hvilket bilde som kjører.**");
    expect(r.body).toContain(`[siste deploy som sikkert gikk gjennom](${url(7, 1)})`);
    expect(r.body).toContain(`  - [Denne kjøringen](${url(9, 1)}) ${hvorfor}.\n`);
    expect(r.body).not.toContain("Blokkerende funn");

    // Uendret neste uke: ingen ny kommentar, og fortsatt åpen.
    const neste = arena();
    neste.skriv("runner/usikker.md", a.les("runner/usikker.md"));
    expect(vakt(rapport([]), [], [åpen(r.body)], undefined, {}, neste).kall).toEqual([expect.stringMatching(/^issue edit 50 /)]);
  });

  test("usikkert bilde uten åpen issue åpner en", () => {
    const { a } = finn([kjøring(9, "failure", "2026-12-19T09:00:00Z"), ...OK], linje(IMG), {}, { "api-9-attempts-1-jobs": jobber("failure") });
    const r = vakt(rapport([]), [], [], undefined, {}, a);
    expect(r.kall).toEqual([expect.stringMatching(/^issue create /)]);
    expect(r.body).toContain(url(9, 1));
  });

  test.each([
    ["et tidligere forsøk", [kjøring(9, "failure", "2026-12-19T09:00:00Z", 2), ...OK], "could not read attempt 1 of run 9"],
    ["stegene i en kjøring", [kjøring(9, "failure", "2026-12-19T09:00:00Z"), ...OK], "could not read the steps of"],
  ])("når %s ikke kan leses, stopper steget", (_navn, runs, melding) => {
    const r = finn(runs, linje(IMG));
    expect(r.kode).toBe(1);
    expect(r.ut).toContain(`::error::${melding}`);
    expect(r.output).toBe("");
  });

  test.each([
    ["ingen vellykket deploy", [kjøring(9, null, "2026-12-19T09:00:00Z")], linje(IMG), {}, "no successful run"],
    ["kjøringene kan ikke listes", OK, "", { GH_FEIL: "/runs" }, "could not list the runs"],
    ["loggen er slettet", OK, "", { GH_FEIL: "run view" }, "GitHub keeps logs for 90 days"],
    ["loggen er tom", OK, "", {}, "names no deployed melosys-muninn digest"],
    ["bare et annet bilde", OK, linje(IMG.replace("/melosys-muninn:", "/melosys-muninn-yggdrasil:")), {}, "names no deployed"],
    ["bare en tag", OK, linje(IMG.split("@")[0]!), {}, "names no deployed"],
    ["to ulike digester", OK, linje(IMG) + linje(IMG.replace("878c", "0000")), {}, "more than one"],
  ])("%s stopper", (_navn, runs, logg, env, melding) => {
    const r = finn(runs, logg, env as Record<string, string>);
    expect(r.kode).toBe(1);
    expect(r.ut).toContain("::error::");
    expect(r.ut).toContain(melding);
    expect(r.output).toBe("");
  });
});

describe.skipIf(!harVerktøy)("trivy-vakt.yml: skanningen", () => {
  test("henter digesten og skanner den", () => {
    const a = arena();
    expect(a.kjør(SKANN).kode).toBe(0);
    expect(a.docker()).toContain(`pull ${IMG}\n`);
    expect(a.docker()).toContain("image --input /work/image.tar --scanners vuln");
  });

  test.each([["pull "], ["save "], ["image --input"], ["version --format"]])("docker-feil i «%s» stopper", (DOCKER_FEIL) => {
    const r = arena().kjør(SKANN, { DOCKER_FEIL });
    expect(r.kode).toBe(1);
    expect(r.ut).toContain("::error::");
  });
});

describe("trivy-vakt.yml: lik deploy-porten", () => {
  const port = stegKropp(deployYml, "Scan the pushed image; stop on Critical and fixable High")!.split("\n");
  // Linjene som avgjør hva som skannes og når en rapport er ubrukelig.
  test.each([
    ["docker run --rm -v \"$DIR:/work\"", SKANN],
    ["image --input /work/image.tar", SKANN],
    ["docker save ", SKANN],
    ["version --format json", SKANN],
    ["jq -e -s 'length == 1", VURDER],
    ["refusing to treat it as clean", VURDER],
  ])("linja med «%s» er den samme", (del, steg) => {
    const linjer = port.filter((l) => l.includes(del));
    expect(linjer).toHaveLength(1);
    expect(stegKropp(yml, steg)!.split("\n")).toContain(linjer[0]!);
  });

  test("samme trivy-bilde, lister, vars og bildenavn som deployene", () => {
    const deployer = ["deploy.yml", "deploy-yggdrasil.yml"].map((f) => {
      const t = les(".github", "workflows", f);
      const d = Bun.YAML.parse(t) as { env: Record<string, string>; jobs: Record<string, { steps: Steg[] }> };
      expect(flyt.env.TRIVY_IMAGE).toBe(d.env.TRIVY_IMAGE!);
      const steg = Object.values(d.jobs)[0]!.steps;
      const bygg = steg.find((s) => s.uses?.startsWith("nais/docker-build-push@"))!;
      const suffiks = bygg.with!.image_suffix;
      const vars = /^ +VARS: (\S+)$/m.exec(t)![1]!;
      return {
        app: (JSON.parse(les(vars.replace("deploy/", ""))) as { app_name: string }).app_name,
        deploy_workflow: f,
        image_name: `melosys-muninn${suffiks ? `-${suffiks}` : ""}`,
        vars,
        unntak: /--slurpfile unntak deploy\/(\S+)/.exec(t)![1]!,
      };
    });
    expect(jobb.strategy.matrix.include).toEqual(deployer);
  });

  test("deployene har ett steg med navnet vakten leter etter, og et avvist bilde når det ikke", () => {
    for (const f of ["deploy.yml", "deploy-yggdrasil.yml"]) {
      const d = Bun.YAML.parse(les(".github", "workflows", f)) as { jobs: Record<string, { steps: (Steg & { if?: string })[] }> };
      const steg = Object.values(d.jobs).flatMap((j) => j.steps).filter((s) => s.name === "Deploy to nais");
      expect(steg).toHaveLength(1);
      expect(steg[0]!.if).toBeUndefined();
      expect(steg[0]!.uses).toStartWith("nais/deploy/actions/deploy@");
    }
  });

  test("bare de rettighetene som trengs, én kjøring om gangen, og pipefail", () => {
    expect(flyt.permissions).toEqual({});
    expect(jobb.permissions).toEqual({ contents: "read", actions: "read", "id-token": "write", issues: "write" });
    expect(Object.keys(flyt.on).sort()).toEqual(["schedule", "workflow_dispatch"]);
    expect(flyt.concurrency).toEqual({ group: "trivy-vakt", "cancel-in-progress": false });
    expect(flyt.defaults.run.shell).toBe("bash");
    for (const s of jobb.steps) if (s.uses) expect(s.uses).toMatch(/@[0-9a-f]{40}$/);
  });
});
