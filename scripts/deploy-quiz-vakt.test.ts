// Fagquizen (plan muninn-fag-quiz, P5), to vakter:
//
// 1. nais/app.yaml: setter den WIKI_QUIZ_BANKS, må WIKI_ANSWER_RETENTION_DAYS
//    og WIKI_ANSWER_UNEXPORTED_DAYS være nøyaktig "30" og "90". Bankens
//    TryggNok-avsnitt lover at vurderingene slettes 30 dager etter eksport og
//    90 dager uten, og muninns sveip (muninn #986) leser de to variablene;
//    uten dem slettes ingenting. Banken må også ligge i `.quiz/` rett under en
//    speilrot, under wikinavnet WIKI_EXTRA gir den roten.
// 2. deploy.yml-steget «WIKI_QUIZ_BANKS in app.yaml needs a muninn ref
//    carrying #988»: run-kroppen kjøres mot et lokalt git-repo med en grunn
//    klone, som actions/checkout lager, så vakten testes slik den står i
//    arbeidsflyten. Commiten den krever, er festet her. En `git` som logger
//    argumentene, viser hvordan historikken hentes, og kan la klonen bli grunn.
// 3. deploy.yml-steget «WIKI_QUIZ_BANKS in app.yaml needs 30/90-day verdict
//    retention»: oppbevaringskravet fra 1., i deployen, siden deploy.yml kan
//    kjøres fra hvilken som helst gren.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { stegKropp } from "./arbeidsflyt-steg.ts";

const ROT = path.join(import.meta.dir, "..");
const APP_YAML = readFileSync(path.join(ROT, "nais", "app.yaml"), "utf8");
const YML = readFileSync(path.join(ROT, ".github", "workflows", "deploy.yml"), "utf8");
const STEG = "WIKI_QUIZ_BANKS in app.yaml needs a muninn ref carrying #988";
/** muninn #988: «Close the fag quiz save protocol's four follow-up cells». */
const PR_988 = "21430d665879d4f5804389f093b4cf6c202a561c";

const tmp = mkdtempSync(path.join(tmpdir(), "deploy-quiz-vakt-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

// ── 1. app.yaml ──────────────────────────────────────────────────

/**
 * Hver `- name: X` med `value:` på linjen under i env-listen, uten
 * kommentarlinjer, anførselstegn og en kommentar etter verdien. Et navn som
 * står to ganger, gir begge verdiene (Kubernetes bruker den siste).
 */
function envVerdier(yaml: string): Map<string, string[]> {
  const linjer = yaml.split("\n").filter((l) => !/^\s*#/.test(l));
  const ut = new Map<string, string[]>();
  for (let i = 0; i < linjer.length; i++) {
    const navn = /^\s*- name:\s*"?([A-Z0-9_]+)"?\s*(#.*)?$/.exec(linjer[i]!);
    if (!navn) continue;
    const verdi = /^\s*value:\s*(.*?)\s*$/.exec(linjer[i + 1] ?? "");
    const v = verdi ? verdi[1]!.replace(/\s+#.*$/, "").replace(/^"(.*)"$|^'(.*)'$/, "$1$2") : "(ingen value-linje)";
    ut.set(navn[1]!, [...(ut.get(navn[1]!) ?? []), v]);
  }
  return ut;
}

/** Hva som er galt med quizoppsettet i app.yaml, eller en tom liste. */
function quizProblemer(yaml: string): string[] {
  const env = envVerdier(yaml);
  const banker = env.get("WIKI_QUIZ_BANKS");
  // Navnet hvor som helst utenfor en kommentarlinje: en annen form enn
  // `- name:` setter også variabelen, og da må oppsettet sjekkes.
  const nevnt = yaml.split("\n").some((l) => !/^\s*#/.test(l) && /(^|[^A-Za-z0-9_])WIKI_QUIZ_BANKS([^A-Za-z0-9_]|$)/.test(l));
  if (!banker && !nevnt) return [];
  if (!banker) return ["WIKI_QUIZ_BANKS står i en form vakten ikke leser — skriv den som `- name:` med `value:` på linjen under"];
  const problemer: string[] = [];
  for (const [navn, ønsket] of [["WIKI_ANSWER_RETENTION_DAYS", "30"], ["WIKI_ANSWER_UNEXPORTED_DAYS", "90"]] as const) {
    const v = env.get(navn) ?? [];
    if (v.length !== 1 || v[0] !== ønsket) problemer.push(`${navn} må være nøyaktig "${ønsket}" (én gang) når WIKI_QUIZ_BANKS er satt, er ${v.length ? v.join(", ") : "ikke satt"}`);
  }
  if (banker.length !== 1) return [...problemer, "WIKI_QUIZ_BANKS står mer enn én gang"];
  const speil = new Set((env.get("WIKI_BUCKET_MIRRORS")?.[0] ?? "").split(",").map((e) => e.slice(e.indexOf("=") + 1).trim()).filter(Boolean));
  const ekstra = new Map((env.get("WIKI_EXTRA")?.[0] ?? "").split(",").map((e) => [e.slice(0, e.indexOf("=")).trim().toLowerCase(), e.slice(e.indexOf("=") + 1).trim()] as const));
  for (const oppføring of banker[0]!.split(",").map((e) => e.trim()).filter(Boolean)) {
    const er = oppføring.indexOf("=");
    const wiki = oppføring.slice(0, er).trim().toLowerCase();
    const mappe = oppføring.slice(er + 1).trim();
    const rot = path.posix.dirname(mappe);
    if (er < 1 || path.posix.basename(mappe) !== ".quiz") problemer.push(`«${oppføring}»: banken må være \`.quiz\` rett under en speilrot`);
    else if (!speil.has(rot)) problemer.push(`«${oppføring}»: ${rot} er ingen rot i WIKI_BUCKET_MIRRORS, så muninn avviser banken`);
    else if (ekstra.get(wiki) !== rot) problemer.push(`«${oppføring}»: WIKI_EXTRA gir ikke ${wiki} roten ${rot}, så quizruten finner ikke banken`);
  }
  return problemer;
}

const app = (env: string) => `spec:\n  env:\n    - name: LOG_DIR\n      value: none\n${env}`;
const SPEIL = `    - name: WIKI_BUCKET_MIRRORS\n      value: "gs://b=/tmp/wikis/fag"\n    - name: WIKI_EXTRA\n      value: "fag=/tmp/wikis/fag"\n`;
const BANK = `    - name: WIKI_QUIZ_BANKS\n      value: "fag=/tmp/wikis/fag/.quiz"\n`;
const oppbevaring = (eksport: string, ueksportert: string) =>
  `    - name: WIKI_ANSWER_RETENTION_DAYS\n      value: ${eksport}\n    - name: WIKI_ANSWER_UNEXPORTED_DAYS\n      value: ${ueksportert}\n`;

describe("app.yaml: quizbanken og oppbevaringen", () => {
  test("den ekte app.yaml setter banken for melosys-fagwiki, med 30 og 90 dager", () => {
    expect(envVerdier(APP_YAML).get("WIKI_QUIZ_BANKS")).toEqual(["melosys-fagwiki=/tmp/wikis/melosys-fagwiki/.quiz"]);
    expect(quizProblemer(APP_YAML)).toEqual([]);
  });

  test("med banken og 30/90 i alle skrivemåter: ingen problemer", () => {
    for (const [a, b] of [['"30"', '"90"'], ["'30'", "'90'"], ['"30"  # dager', '"90"']]) {
      expect(quizProblemer(app(SPEIL + BANK + oppbevaring(a!, b!)))).toEqual([]);
    }
  });

  test("uten banken gjelder ingen krav", () => {
    expect(quizProblemer(app(SPEIL))).toEqual([]);
    expect(quizProblemer(app(`${SPEIL}    # - name: WIKI_QUIZ_BANKS\n    #   value: "fag=/tmp/wikis/fag/.quiz"\n`))).toEqual([]);
  });

  test.each([
    ["uten oppbevaring", "", 2],
    ["bare eksportregelen", `    - name: WIKI_ANSWER_RETENTION_DAYS\n      value: "30"\n`, 1],
    ["andre dager", oppbevaring('"31"', '"90"'), 1],
    ["0 slår av en regel", oppbevaring('"30"', '"0"'), 1],
    ["kommentert ut", `    # - name: WIKI_ANSWER_RETENTION_DAYS\n    #   value: "30"\n${oppbevaring('"30"', '"90"').split("\n").slice(2).join("\n")}`, 1],
    ["satt to ganger", oppbevaring('"30"', '"90"') + `    - name: WIKI_ANSWER_RETENTION_DAYS\n      value: "60"\n`, 1],
  ])("med banken og %s: feiler", (_, oppføringer, antall) => {
    const p = quizProblemer(app(SPEIL + BANK + oppføringer));
    expect(p).toHaveLength(antall);
    for (const linje of p) expect(linje).toMatch(/WIKI_ANSWER_(RETENTION|UNEXPORTED)_DAYS må være nøyaktig/);
  });

  test("banken i en form vakten ikke leser, feiler", () => {
    expect(quizProblemer(app(`${SPEIL}    - { name: WIKI_QUIZ_BANKS, value: "fag=/tmp/wikis/fag/.quiz" }\n${oppbevaring('"30"', '"90"')}`))).toEqual([
      "WIKI_QUIZ_BANKS står i en form vakten ikke leser — skriv den som `- name:` med `value:` på linjen under",
    ]);
  });

  test.each([
    ["utenfor .quiz", "fag=/tmp/wikis/fag/quiz", "rett under en speilrot"],
    ["dypere enn rett under roten", "fag=/tmp/wikis/fag/x/.quiz", "ingen rot i WIKI_BUCKET_MIRRORS"],
    ["under en rot som ikke speiles", "fag=/tmp/wikis/annen/.quiz", "ingen rot i WIKI_BUCKET_MIRRORS"],
    ["under et annet wikinavn", "felles=/tmp/wikis/fag/.quiz", "WIKI_EXTRA gir ikke felles"],
  ])("en bank %s: feiler", (_, verdi, grunn) => {
    const p = quizProblemer(app(`${SPEIL}    - name: WIKI_QUIZ_BANKS\n      value: "${verdi}"\n${oppbevaring('"30"', '"90"')}`));
    expect(p).toHaveLength(1);
    expect(p[0]).toContain(grunn);
  });
});

// ── 2. deploy.yml ────────────────────────────────────────────────

const kropp = stegKropp(YML, STEG);

function git(cwd: string, ...args: string[]): string {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString().trim();
}

// Et oppdiktet «muninn»: A → MIN → B på main, og C på en sidegren fra A.
const kilde = path.join(tmp, "kilde");
mkdirSync(kilde);
git(kilde, "init", "-q", "-b", "main");
// allowFilter blir stående: får steget `--filter` tilbake, skal kilden ta imot
// filteret, så krasjet git 2.56.1 har i pack-objects, vises her også.
git(kilde, "config", "uploadpack.allowFilter", "true");
git(kilde, "config", "uploadpack.allowAnySHA1InWant", "true");
const commit = (melding: string) => {
  writeFileSync(path.join(kilde, "f.txt"), `${melding}\n`);
  git(kilde, "add", "f.txt");
  git(kilde, "commit", "-q", "-m", melding);
  return git(kilde, "rev-parse", "HEAD");
};
const A = commit("a");
const MIN = commit("min");
const B = commit("b");
git(kilde, "checkout", "-q", "-b", "side", A);
const C = commit("c");
git(kilde, "checkout", "-q", "main");

// En `git` først på PATH som skriver argumentene sine til GIT_LOGG og så
// kjører den ekte; med INGEN_HENTING=1 gjør `fetch` ingenting og lykkes, så
// klonen forblir grunn etter en henting som sa OK.
const EKTE_GIT = Bun.which("git")!;
const omslag = path.join(tmp, "omslag");
mkdirSync(omslag);
writeFileSync(
  path.join(omslag, "git"),
  `#!/bin/bash\nprintf '%s\\n' "$*" >> "$GIT_LOGG"\nfor a in "$@"; do [ "$a" = fetch ] && [ "$INGEN_HENTING" = 1 ] && exit 0; done\nexec "${EKTE_GIT}" "$@"\n`,
);
chmodSync(path.join(omslag, "git"), 0o755);

let n = 0;
/**
 * Kjører steget som Actions gjør (`bash -e`), med en grunn klone av `sha` i
 * `muninn/` (`muninn: "mangler"` eller `"tom"` gir ingen klone). Gir også
 * git-kallene steget gjorde.
 */
function vakt(
  appYaml: string,
  sha: string,
  opts: { min?: string; kilde?: string; utenKlone?: boolean; muninn?: "mangler" | "tom"; ingenHenting?: boolean } = {},
) {
  const dir = path.join(tmp, `kjøring-${++n}`);
  mkdirSync(path.join(dir, "deploy", "nais"), { recursive: true });
  writeFileSync(path.join(dir, "deploy", "nais", "app.yaml"), appYaml);
  if (opts.muninn === "tom") mkdirSync(path.join(dir, "muninn"));
  if (!opts.utenKlone && !opts.muninn) {
    // Som actions/checkout: init, remote, én commit dyp.
    const m = path.join(dir, "muninn");
    mkdirSync(m);
    git(m, "init", "-q");
    git(m, "remote", "add", "origin", `file://${kilde}`);
    git(m, "fetch", "-q", "--no-tags", "--depth=1", "origin", sha);
    git(m, "checkout", "-q", "FETCH_HEAD");
    if (opts.kilde !== undefined) git(m, "remote", "set-url", "origin", opts.kilde);
  }
  const skript = path.join(dir, "steg.sh");
  writeFileSync(skript, kropp!);
  const logg = path.join(dir, "git.logg");
  writeFileSync(logg, "");
  const r = Bun.spawnSync(["bash", "-e", skript], {
    cwd: dir,
    env: {
      PATH: `${omslag}:${process.env.PATH}`,
      HOME: process.env.HOME,
      MUNINN_SHA: sha,
      QUIZ_MIN_COMMIT: opts.min ?? MIN,
      GIT_LOGG: logg,
      ...(opts.ingenHenting ? { INGEN_HENTING: "1" } : {}),
    },
  });
  const kall = readFileSync(logg, "utf8").split("\n").filter(Boolean);
  return { kode: r.exitCode, ut: r.stdout.toString() + r.stderr.toString(), kall };
}

const MED_BANK = app(BANK);

describe("deploy.yml: en muninn-ref eldre enn #988 avvises når banken er satt", () => {
  test("steget finnes, har en run-kropp og krever #988", () => {
    expect(kropp).toContain("merge-base --is-ancestor");
    const start = YML.indexOf(`- name: ${STEG}`);
    const neste = YML.indexOf("\n      - name:", start + 1);
    expect(YML.slice(start, neste)).toContain(`QUIZ_MIN_COMMIT: ${PR_988}`);
  });

  test("steget står etter at MUNINN_SHA er satt", () => {
    expect(YML.indexOf('echo "MUNINN_SHA=$SHA" >> "$GITHUB_ENV"')).toBeLessThan(YML.indexOf(`- name: ${STEG}`));
    expect(YML.indexOf(`- name: ${STEG}`)).toBeGreaterThan(0);
  });

  // Hele suksesslinjen og ingen ::error::: feilmeldingen for en henting som
  // feiler, inneholder også «contains #988».
  const består = (sha: string) => `nais/app.yaml sets WIKI_QUIZ_BANKS and muninn ${sha} contains #988 (${MIN})`;

  test("commiten selv består, også fra en grunn klone av en commit som ikke er grentuppen", () => {
    const r = vakt(MED_BANK, MIN);
    expect(r.ut).not.toContain("::error::");
    expect(r.ut.split("\n")).toContain(består(MIN));
    expect(r.kode).toBe(0);
  });

  test("en etterkommer består", () => {
    const r = vakt(MED_BANK, B);
    expect(r.ut).not.toContain("::error::");
    expect(r.ut.split("\n")).toContain(består(B));
    expect(r.kode).toBe(0);
  });

  test("forelderen avvises", () => {
    const r = vakt(MED_BANK, A);
    expect(r.kode).toBe(1);
    expect(r.ut).toContain("does not contain #988");
  });

  test("en gren som ikke har commiten, avvises", () => {
    const r = vakt(MED_BANK, C);
    expect(r.kode).toBe(1);
    expect(r.ut).toContain("does not contain #988");
  });

  test("en historikk som ikke kan hentes, avvises", () => {
    const r = vakt(MED_BANK, B, { kilde: `file://${path.join(tmp, "finnes-ikke")}` });
    expect(r.kode).toBe(1);
    expect(r.ut).toContain("could not fetch muninn's commit history");
  });

  test("en commit git ikke finner, avvises", () => {
    const r = vakt(MED_BANK, B, { min: "0123456789abcdef0123456789abcdef01234567" });
    expect(r.kode).toBe(1);
    expect(r.ut).toContain("could not compare");
  });

  test("historikken hentes med en ren --unshallow, uten --filter og aldri til en fast dybde", () => {
    const r = vakt(MED_BANK, B);
    expect(r.kode).toBe(0);
    const henting = r.kall.filter((k) => k.split(" ").includes("fetch"));
    expect(henting).toHaveLength(1);
    const args = henting[0]!.split(" ");
    expect(args).toContain("--unshallow");
    expect(args.filter((a) => a.startsWith("--filter") || a.startsWith("--depth") || a.startsWith("--deepen") || a.startsWith("--shallow"))).toEqual([]);
  });

  test("en henting som lykkes, men lar klonen være grunn, avvises", () => {
    const r = vakt(MED_BANK, B, { ingenHenting: true });
    expect(r.kode).toBe(1);
    expect(r.ut).toContain("muninn's history is still shallow after the fetch");
  });

  test.each([["mangler"], ["tom"]] as const)("med MUNINN_SHA, men en muninn-mappe som %s, avvises", (muninn) => {
    const r = vakt(MED_BANK, B, { muninn });
    expect(r.kode).toBe(1);
    expect(r.ut).toContain("could not read the muninn checkout");
  });

  test("uten MUNINN_SHA avvises", () => {
    const r = vakt(MED_BANK, "", { utenKlone: true });
    expect(r.kode).toBe(1);
    expect(r.ut).toContain("MUNINN_SHA is not set");
  });

  test("uten banken, eller bare i en kommentar, sjekkes ingenting", () => {
    for (const yaml of [app(""), app('    # - name: WIKI_QUIZ_BANKS\n    #   value: "x"\n')]) {
      const r = vakt(yaml, A);
      expect(r.kode).toBe(0);
      expect(r.ut).toContain("nothing to check");
    }
  });

  test("banken i flytform teller", () => {
    expect(vakt(app('    - { name: WIKI_QUIZ_BANKS, value: "x" }\n'), A).kode).toBe(1);
  });
});

// ── 3. deploy.yml: oppbevaringen ─────────────────────────────────
// Samme krav som quizProblemer stiller til oppbevaringen, men i steget som
// stopper en deploy fra hvilken som helst gren (deploy.yml er workflow_dispatch).

const STEG_OPPBEVARING = "WIKI_QUIZ_BANKS in app.yaml needs 30/90-day verdict retention";
const oppbevaringKropp = stegKropp(YML, STEG_OPPBEVARING);

function oppbevaringVakt(appYaml: string) {
  const dir = path.join(tmp, `oppbevaring-${++n}`);
  mkdirSync(path.join(dir, "deploy", "nais"), { recursive: true });
  writeFileSync(path.join(dir, "deploy", "nais", "app.yaml"), appYaml);
  const skript = path.join(dir, "steg.sh");
  writeFileSync(skript, oppbevaringKropp!);
  const r = Bun.spawnSync(["bash", "-e", skript], { cwd: dir, env: { PATH: process.env.PATH, HOME: process.env.HOME } });
  return { kode: r.exitCode, ut: r.stdout.toString() + r.stderr.toString() };
}

const EKSPORT_30 = `    - name: WIKI_ANSWER_RETENTION_DAYS\n      value: "30"\n`;
const UEKSPORTERT_90 = `    - name: WIKI_ANSWER_UNEXPORTED_DAYS\n      value: "90"\n`;

describe("deploy.yml: banken krever 30/90 dagers oppbevaring", () => {
  test("steget finnes og har en run-kropp", () => {
    expect(oppbevaringKropp).toContain("WIKI_ANSWER_RETENTION_DAYS=30");
    expect(oppbevaringKropp).toContain("WIKI_ANSWER_UNEXPORTED_DAYS=90");
  });

  test("den ekte app.yaml består", () => {
    const r = oppbevaringVakt(APP_YAML);
    expect(r.ut).toContain('WIKI_ANSWER_RETENTION_DAYS is "30"');
    expect(r.ut).toContain('WIKI_ANSWER_UNEXPORTED_DAYS is "90"');
    expect(r.kode).toBe(0);
  });

  test("30/90 i alle skrivemåter består", () => {
    for (const [a, b] of [['"30"', '"90"'], ["'30'", "'90'"], ['"30"  # dager', '"90"'], ["30", "90"]]) {
      const r = oppbevaringVakt(app(SPEIL + BANK + oppbevaring(a!, b!)));
      expect(r.kode).toBe(0);
    }
  });

  test.each([
    ["i anførselstegn", '    - name: "WIKI_ANSWER_RETENTION_DAYS"'],
    ["med en kommentar etter", "    - name: WIKI_ANSWER_RETENTION_DAYS  # kommentar"],
  ])("navnet %s består", (_, navnelinje) => {
    const r = oppbevaringVakt(app(`${SPEIL}${BANK}${navnelinje}\n      value: "30"\n${UEKSPORTERT_90}`));
    expect(r.ut).toContain('WIKI_ANSWER_RETENTION_DAYS is "30"');
    expect(r.kode).toBe(0);
  });

  test("banken i flytform uten oppbevaring avvises", () => {
    const r = oppbevaringVakt(app(`${SPEIL}    - { name: WIKI_QUIZ_BANKS, value: "fag=/tmp/wikis/fag/.quiz" }\n`));
    expect(r.kode).toBe(1);
    expect(r.ut).not.toContain("nothing to check");
  });

  test("en utkommentert gammel verdi ved siden av 30/90 teller ikke", () => {
    const gammel = `    # - name: WIKI_ANSWER_RETENTION_DAYS\n    #   value: "60"\n`;
    const r = oppbevaringVakt(app(SPEIL + BANK + gammel + oppbevaring('"30"', '"90"')));
    expect(r.ut).toContain('WIKI_ANSWER_RETENTION_DAYS is "30"');
    expect(r.kode).toBe(0);
  });

  test("uten banken, eller bare i en kommentar, sjekkes ingenting", () => {
    for (const yaml of [app(SPEIL), app(`${SPEIL}    # - name: WIKI_QUIZ_BANKS\n    #   value: "x"\n`)]) {
      const r = oppbevaringVakt(yaml);
      expect(r.kode).toBe(0);
      expect(r.ut).toContain("nothing to check");
    }
  });

  test.each([
    ["uten oppbevaring", "", ["WIKI_ANSWER_RETENTION_DAYS", "WIKI_ANSWER_UNEXPORTED_DAYS"]],
    ["bare eksportregelen", `    - name: WIKI_ANSWER_RETENTION_DAYS\n      value: "30"\n`, ["WIKI_ANSWER_UNEXPORTED_DAYS"]],
    ["31 dager", oppbevaring('"31"', '"90"'), ["WIKI_ANSWER_RETENTION_DAYS"]],
    ["0 slår av en regel", oppbevaring('"30"', '"0"'), ["WIKI_ANSWER_UNEXPORTED_DAYS"]],
    ["900 dager", oppbevaring('"30"', '"900"'), ["WIKI_ANSWER_UNEXPORTED_DAYS"]],
    ["kommentert ut", `    # - name: WIKI_ANSWER_RETENTION_DAYS\n    #   value: "30"\n${oppbevaring('"30"', '"90"').split("\n").slice(2).join("\n")}`, ["WIKI_ANSWER_RETENTION_DAYS"]],
    ["satt to ganger", oppbevaring('"30"', '"90"') + `    - name: WIKI_ANSWER_RETENTION_DAYS\n      value: "30"\n`, ["WIKI_ANSWER_RETENTION_DAYS"]],
    ["i flytform", `    - { name: WIKI_ANSWER_RETENTION_DAYS, value: "30" }\n${oppbevaring('"30"', '"90"').split("\n").slice(2).join("\n")}`, ["WIKI_ANSWER_RETENTION_DAYS"]],
    ["en value til etter 30", `${EKSPORT_30}      value: "0"\n${UEKSPORTERT_90}`, ["WIKI_ANSWER_RETENTION_DAYS"]],
    ["en value til etter 90", `${EKSPORT_30}${UEKSPORTERT_90}      value: "0"\n`, ["WIKI_ANSWER_UNEXPORTED_DAYS"]],
    ["valueFrom etter 30", `${EKSPORT_30}      valueFrom:\n        secretKeyRef: { name: s, key: k }\n${UEKSPORTERT_90}`, ["WIKI_ANSWER_RETENTION_DAYS"]],
    ["valueFrom etter 90", `${EKSPORT_30}${UEKSPORTERT_90}      valueFrom:\n        secretKeyRef: { name: s, key: k }\n`, ["WIKI_ANSWER_UNEXPORTED_DAYS"]],
  ])("med banken og %s: avvises", (_, oppføringer, feil) => {
    const r = oppbevaringVakt(app(SPEIL + BANK + oppføringer));
    expect(r.kode).toBe(1);
    const feillinjer = r.ut.split("\n").filter((l) => l.startsWith("::error::"));
    expect(feillinjer.map((l) => /so (WIKI_ANSWER_\w+) must/.exec(l)?.[1])).toEqual(feil);
  });
});
