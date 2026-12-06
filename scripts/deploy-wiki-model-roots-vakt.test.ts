// Kjører `run:`-kroppen til deploy.yml-steget «WIKI_MODEL_ROOTS in app.yaml
// needs a muninn ref that reads it» mot syntetiske app.yaml og config.ts, så
// vakten testes slik den står i arbeidsflyten og ikke som en avskrift.
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const STEG = "WIKI_MODEL_ROOTS in app.yaml needs a muninn ref that reads it";

/** `run: |`-kroppen til steget med navnet `steg`, uten innrykket. */
function stegKropp(yml: string, steg: string): string | undefined {
  const linjer = yml.split("\n");
  const start = linjer.findIndex((l) => l.trim() === `- name: ${steg}`);
  if (start === -1) return undefined;
  const stegInnrykk = linjer[start]!.indexOf("-");
  for (let i = start + 1; i < linjer.length; i++) {
    const l = linjer[i]!;
    const innrykk = l.length - l.trimStart().length;
    if (l.trim() && innrykk <= stegInnrykk) return undefined;
    const m = /^(\s*)run: \|\s*$/.exec(l);
    if (!m) continue;
    const kropp: string[] = [];
    for (let j = i + 1; j < linjer.length; j++) {
      const k = linjer[j]!;
      if (k.trim() && k.length - k.trimStart().length <= m[1]!.length) break;
      kropp.push(k);
    }
    const minst = Math.min(...kropp.filter((k) => k.trim()).map((k) => k.length - k.trimStart().length));
    return kropp.map((k) => k.slice(minst)).join("\n");
  }
  return undefined;
}

const yml = readFileSync(path.join(import.meta.dir, "..", ".github", "workflows", "deploy.yml"), "utf8");
const kropp = stegKropp(yml, STEG);

const tmp = mkdtempSync(path.join(tmpdir(), "deploy-roots-vakt-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

let n = 0;
function vakt(appYaml: string | null, configTs: string | null) {
  const dir = path.join(tmp, String(++n));
  mkdirSync(path.join(dir, "deploy", "nais"), { recursive: true });
  mkdirSync(path.join(dir, "muninn", "src"), { recursive: true });
  if (appYaml !== null) writeFileSync(path.join(dir, "deploy", "nais", "app.yaml"), appYaml);
  if (configTs !== null) writeFileSync(path.join(dir, "muninn", "src", "config.ts"), configTs);
  // Som Actions kjører et steg uten `shell:`: `bash -e {0}`, uten pipefail.
  const skript = path.join(dir, "steg.sh");
  writeFileSync(skript, kropp!);
  const r = Bun.spawnSync(["bash", "-e", skript], { cwd: dir });
  return { kode: r.exitCode, ut: r.stdout.toString() };
}

const appMed = (linje: string) => `spec:\n  env:\n    - name: LOG_DIR\n      value: none\n${linje}\n      value: /tmp/wikis/melosys-fagwiki\n`;
const MED = "export function wikiModelRootsFromEnv() { return process.env.WIKI_MODEL_ROOTS; }\n";
const UTEN = "export function wikiReadonlyRootsFromEnv() { return process.env.WIKI_READONLY_ROOTS; }\n";

test("steget finnes og har en run-kropp", () => {
  expect(kropp).toContain("WIKI_MODEL_ROOTS");
});

test("satt i app.yaml og nevnt i config.ts: består", () => {
  const r = vakt(appMed("    - name: WIKI_MODEL_ROOTS"), MED);
  expect(r.kode).toBe(0);
  expect(r.ut).toContain("names it");
});

test("satt i app.yaml, også med anførselstegn eller en kommentar etter, men ikke i config.ts: feiler", () => {
  for (const linje of ["    - name: WIKI_MODEL_ROOTS", '    - name: "WIKI_MODEL_ROOTS"', "    - name: WIKI_MODEL_ROOTS  # fagwiki-søket"]) {
    const r = vakt(appMed(linje), UTEN);
    expect(r.kode).toBe(1);
    expect(r.ut).toContain("does not name it");
  }
});

const env = (oppføring: string) => `spec:\n  env:\n    - name: LOG_DIR\n      value: none\n${oppføring}\n`;

test.each([
  ["flytform", "    - { name: WIKI_MODEL_ROOTS, value: /x }"],
  ["flytform uten mellomrom", "    - {name: WIKI_MODEL_ROOTS,value: /x}"],
  ["name er ikke første nøkkel", "    - value: /x\n      name: WIKI_MODEL_ROOTS"],
  ["blokkskalar", "    - name: >-\n        WIKI_MODEL_ROOTS\n      value: /x"],
  ["valueFrom", "    - name: WIKI_MODEL_ROOTS\n      valueFrom:\n        configMapKeyRef: { name: fagwiki, key: roots }"],
  ["etter en # inne i en verdi", '    - { value: "/wikis#1", name: WIKI_MODEL_ROOTS }'],
  ["kommentar etter navnet", "    - name: WIKI_MODEL_ROOTS # fagwiki-søket\n      value: /x"],
  ["etter « #» i en verdi med doble anførselstegn", '    - { value: "/w #1", name: WIKI_MODEL_ROOTS }'],
  ["etter « #» i en verdi med enkle anførselstegn", "    - { value: '/w #1', name: WIKI_MODEL_ROOTS }"],
])("%s i app.yaml, men ikke i config.ts: feiler", (_, oppføring) => {
  const r = vakt(env(oppføring), UTEN);
  expect(r.kode).toBe(1);
  expect(r.ut).toContain("does not name it");
});

test("flytform i app.yaml og nevnt i config.ts: består", () => {
  const r = vakt(env("    - { name: WIKI_MODEL_ROOTS, value: /x }"), MED);
  expect(r.kode).toBe(0);
  expect(r.ut).toContain("names it");
});

test("bare nevnt i en kommentar i app.yaml: består uten å sjekke muninn", () => {
  const r = vakt(appMed("    # - name: WIKI_MODEL_ROOTS"), UTEN);
  expect(r.kode).toBe(0);
  expect(r.ut).toContain("nothing to check");
});

test("et annet navn som inneholder WIKI_MODEL_ROOTS teller ikke", () => {
  for (const navn of ["WIKI_MODEL_ROOTS_OLD", "XWIKI_MODEL_ROOTS", "_WIKI_MODEL_ROOTS"]) {
    const r = vakt(env(`    - { name: ${navn}, value: /x }`), UTEN);
    expect(r.kode).toBe(0);
    expect(r.ut).toContain("nothing to check");
  }
});

// Vakten fjerner bare hele kommentarlinjer: å skille en kommentar etter en
// verdi fra en « #» inne i en verdi krever en YAML-parser. Et navn i en
// kommentar etter en verdi gir derfor en falsk alarm, som stopper deployen.
test("en kommentar etter en annen verdi som nevner navnet, teller og feiler uten config.ts", () => {
  const r = vakt(env("    - name: LOG_LEVEL # ikke WIKI_MODEL_ROOTS ennå\n      value: info"), UTEN);
  expect(r.kode).toBe(1);
  expect(r.ut).toContain("does not name it");
});

test("en kommentarlinje i kolonne 0 teller ikke", () => {
  const r = vakt(`# WIKI_MODEL_ROOTS kommer senere\n${env("    - name: LOG_LEVEL\n      value: info")}`, UTEN);
  expect(r.kode).toBe(0);
  expect(r.ut).toContain("nothing to check");
});

// Meldingen sjekkes også: sed og grep gir ulike feilkoder på BSD og GNU.
test("en app.yaml eller config.ts som ikke kan leses, feiler", () => {
  const utenApp = vakt(null, MED);
  expect(utenApp.kode).toBe(1);
  expect(utenApp.ut).toContain("could not read deploy/nais/app.yaml");
  const utenConfig = vakt(appMed("    - name: WIKI_MODEL_ROOTS"), null);
  expect(utenConfig.kode).toBe(1);
  expect(utenConfig.ut).toContain("could not read muninn/src/config.ts");
});
