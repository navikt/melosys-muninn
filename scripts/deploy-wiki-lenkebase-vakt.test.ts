// Kjører `run:`-kroppen til deploy.yml-steget som krever WIKI_READER_BASE_URL i
// app.yaml når en bot kjører wiki-sok, mot syntetiske app.yaml og .mcp.json,
// så vakten testes slik den står i arbeidsflyten og ikke som en avskrift.
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { lenkebase } from "../build/wiki-sok-kjerne.ts";
import { stegKropp } from "./arbeidsflyt-steg.ts";

const STEG = "A bot that runs wiki-sok needs WIKI_READER_BASE_URL in app.yaml, never in .mcp.json";

const yml = readFileSync(path.join(import.meta.dir, "..", ".github", "workflows", "deploy.yml"), "utf8");
const kropp = stegKropp(yml, STEG);

const tmp = mkdtempSync(path.join(tmpdir(), "deploy-lenkebase-vakt-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

let n = 0;
/** `bots` er bot-mappe → innholdet i .mcp.json (null: ingen .mcp.json). */
function vakt(appYaml: string | null, bots: Record<string, string | null>) {
  const dir = path.join(tmp, String(++n));
  mkdirSync(path.join(dir, "deploy", "nais"), { recursive: true });
  mkdirSync(path.join(dir, "deploy", "bots"), { recursive: true });
  if (appYaml !== null) writeFileSync(path.join(dir, "deploy", "nais", "app.yaml"), appYaml);
  for (const [bot, mcp] of Object.entries(bots)) {
    mkdirSync(path.join(dir, "deploy", "bots", bot), { recursive: true });
    if (mcp !== null) writeFileSync(path.join(dir, "deploy", "bots", bot, ".mcp.json"), mcp);
  }
  // Som Actions kjører et steg uten `shell:`: `bash -e {0}`, uten pipefail.
  const skript = path.join(dir, "steg.sh");
  writeFileSync(skript, kropp!);
  const r = Bun.spawnSync(["bash", "-e", skript], { cwd: dir });
  return { kode: r.exitCode, ut: r.stdout.toString() };
}

const ROT = "/tmp/wikis/melosys-fagwiki";
const env = (...oppføringer: [string, string][]) =>
  `spec:\n  env:\n${oppføringer.map(([navn, verdi]) => `    - name: ${navn}\n      value: ${verdi}\n`).join("")}`;
const RØTTER: [string, string][] = [
  ["WIKI_READONLY_ROOTS", `"/tmp/wikis/melosys-felles,${ROT}"`],
  ["WIKI_MODEL_ROOTS", `"${ROT}"`],
];
const MED_BASE = env(["WIKI_READER_BASE_URL", '"https://melosys-muninn.ansatt.nav.no"'], ...RØTTER);
const UTEN_BASE = env(["LOG_DIR", "none"], ...RØTTER);
const mcp = (servere: Record<string, unknown>) => JSON.stringify({ mcpServers: servere });
const WIKI_SOK = { command: "bun", args: ["/app/nais-skanner/build/wiki-sok.ts", "/tmp/wikis/melosys-fagwiki"], env: { DB_PASSWORD: "" } };

test("steget finnes og har en run-kropp", () => {
  expect(kropp).toContain("WIKI_READER_BASE_URL");
});

test("wiki-sok i .mcp.json og WIKI_READER_BASE_URL i app.yaml: består", () => {
  const r = vakt(MED_BASE, { melosys: mcp({ "wiki-sok": WIKI_SOK }) });
  expect(r.kode).toBe(0);
  expect(r.ut).toContain("sets WIKI_READER_BASE_URL for the 1 wiki-sok server(s)");
});

test.each([
  ["nøkkelen wiki-sok", { "wiki-sok": { command: "bun", args: ["/annet/sted.ts"] } }],
  ["et annet navn med wiki-sok.ts som argument", { fagwiki: WIKI_SOK }],
  ["wiki-sok.ts som relativt argument", { fagwiki: { command: "bun", args: ["wiki-sok.ts"] } }],
])("%s uten WIKI_READER_BASE_URL i app.yaml: feiler", (_, servere) => {
  const r = vakt(UTEN_BASE, { melosys: mcp(servere) });
  expect(r.kode).toBe(1);
  expect(r.ut).toContain("nais/app.yaml sets no WIKI_READER_BASE_URL");
});

test("WIKI_READER_BASE_URL bare i en kommentar i app.yaml teller ikke", () => {
  const r = vakt(`${UTEN_BASE}    # - name: WIKI_READER_BASE_URL\n`, { melosys: mcp({ "wiki-sok": WIKI_SOK }) });
  expect(r.kode).toBe(1);
  expect(r.ut).toContain("nais/app.yaml sets no WIKI_READER_BASE_URL");
});

test("ingen bot kjører wiki-sok: består uten WIKI_READER_BASE_URL", () => {
  for (const bots of [{ melosys: mcp({}) }, { melosys: null }, { melosys: mcp({ annet: { command: "bun", args: ["wiki-sok-ikke.ts"] } }) }]) {
    const r = vakt(UTEN_BASE, bots);
    expect(r.kode).toBe(0);
    expect(r.ut).toContain("nothing to check");
  }
});

test.each([
  ["i wiki-sok-serverens env", { "wiki-sok": { ...WIKI_SOK, env: { WIKI_READER_BASE_URL: "https://annen.vert" } } }],
  ["som tom verdi", { "wiki-sok": { ...WIKI_SOK, env: { WIKI_READER_BASE_URL: "" } } }],
  ["i en annen servers env", { "wiki-sok": WIKI_SOK, annen: { command: "x", env: { WIKI_READER_BASE_URL: "https://x" } } }],
])("WIKI_READER_BASE_URL %s i .mcp.json: feiler, også med verdien i app.yaml", (_, servere) => {
  const r = vakt(MED_BASE, { melosys: mcp(servere) });
  expect(r.kode).toBe(1);
  expect(r.ut).toContain("sets WIKI_READER_BASE_URL in the env of server");
});

test("en .mcp.json i en bot-mappe som begynner med punktum, leses også", () => {
  const r = vakt(UTEN_BASE, { melosys: mcp({}), ".skjult": mcp({ "wiki-sok": WIKI_SOK }) });
  expect(r.kode).toBe(1);
  expect(r.ut).toContain("nais/app.yaml sets no WIKI_READER_BASE_URL");
});

test.each([
  ["ugyldig JSON", "{"],
  ["to JSON-dokumenter etter hverandre", `${mcp({})}\n${mcp({ "wiki-sok": WIKI_SOK })}`],
  ["mcpServers er en liste", JSON.stringify({ mcpServers: [] })],
  ["en server er en streng", mcp({ "wiki-sok": "bun wiki-sok.ts" })],
  ["args er en streng", mcp({ fagwiki: { command: "bun", args: "wiki-sok.ts" } })],
])("%s i .mcp.json: feiler", (_, innhold) => {
  const r = vakt(MED_BASE, { melosys: innhold });
  expect(r.kode).toBe(1);
  expect(r.ut).toContain("as a .mcp.json file");
});

test("en app.yaml som ikke kan leses, feiler", () => {
  const r = vakt(null, { melosys: mcp({ "wiki-sok": WIKI_SOK }) });
  expect(r.kode).toBe(1);
  expect(r.ut).toContain("could not read deploy/nais/app.yaml");
});

test.each([
  ["en tom verdi", env(["WIKI_READER_BASE_URL", '""'], ...RØTTER)],
  ["en tom verdi med kommentar etter", env(["WIKI_READER_BASE_URL", '"" # settes senere'], ...RØTTER)],
  ["navnet bare i en kommentar etter en annen verdi", env(["MUNINN_ALLOWED_ORIGINS", '"{{ ingress }}" # WIKI_READER_BASE_URL senere'], ...RØTTER)],
  ["navnet bare i en kommentar etter et annet navn", `spec:\n  env:\n    - name: LOG_DIR  # WIKI_READER_BASE_URL\n      value: none\n${env(...RØTTER).slice("spec:\n  env:\n".length)}`],
  ["navnet bare i en annen oppførings verdi", env(["LOG_DIR", '"WIKI_READER_BASE_URL"'], ...RØTTER)],
  [
    "valueFrom i stedet for value, før en oppføring med en https-verdi",
    `spec:\n  env:\n    - name: WIKI_READER_BASE_URL\n      valueFrom:\n        secretKeyRef: {name: x, key: y}\n${env(["MUNINN_ALLOWED_ORIGINS", '"https://melosys-muninn.ansatt.nav.no"'], ...RØTTER).slice("spec:\n  env:\n".length)}`,
  ],
  ["en verdi som verken er {{ ingress }} eller https", env(["WIKI_READER_BASE_URL", "melosys-muninn"], ...RØTTER)],
  ["bare et lengre navn som begynner med navnet", env(["WIKI_READER_BASE_URL_GAMMEL", '"{{ ingress }}"'], ...RØTTER)],
])("WIKI_READER_BASE_URL med %s i app.yaml: feiler", (_, appYaml) => {
  const r = vakt(appYaml, { melosys: mcp({ "wiki-sok": WIKI_SOK }) });
  expect(r.kode).toBe(1);
  expect(r.ut).toContain("nais/app.yaml sets no WIKI_READER_BASE_URL");
});

test.each([
  ['"{{ ingress }}"', '"{{ ingress }}"'],
  ["https uten anførselstegn og med kommentar", "https://melosys-muninn.ansatt.nav.no # vertsnavnet"],
  ["https i enkle anførselstegn", "'https://melosys-muninn.ansatt.nav.no'"],
])("WIKI_READER_BASE_URL som %s i app.yaml: består", (_, verdi) => {
  const r = vakt(env(["WIKI_READER_BASE_URL", verdi], ...RØTTER), { melosys: mcp({ "wiki-sok": WIKI_SOK }) });
  expect(r.kode).toBe(0);
  expect(r.ut).toContain("sets WIKI_READER_BASE_URL for the 1 wiki-sok server(s)");
});

const BASE: [string, string] = ["WIKI_READER_BASE_URL", '"{{ ingress }}"'];
test.each([
  ["mangler i WIKI_MODEL_ROOTS", env(BASE, RØTTER[0]!, ["WIKI_MODEL_ROOTS", '"/tmp/wikis/fagwiki"'])],
  ["mangler i WIKI_READONLY_ROOTS", env(BASE, ["WIKI_READONLY_ROOTS", '"/tmp/wikis/melosys-felles"'], RØTTER[1]!)],
  ["står bare som starten av en annen rot", env(BASE, ["WIKI_READONLY_ROOTS", `"${ROT}-gammel"`], ["WIKI_MODEL_ROOTS", `"${ROT}-gammel"`])],
  ["står bare som slutten av en annen rot", env(BASE, ["WIKI_READONLY_ROOTS", `"/x${ROT}"`], ["WIKI_MODEL_ROOTS", `"/x${ROT}"`])],
  ["har ingen av listene", env(BASE)],
])("roten i args %s i app.yaml: feiler", (_, appYaml) => {
  const r = vakt(appYaml, { melosys: mcp({ "wiki-sok": WIKI_SOK }) });
  expect(r.kode).toBe(1);
  expect(r.ut).toContain(`root ${ROT}`);
});

test("roten i args er en hel oppføring i begge listene, med mellomrom rundt kommaene: består", () => {
  const appYaml = env(BASE, ["WIKI_READONLY_ROOTS", `"/tmp/wikis/a , ${ROT} , /tmp/wikis/b"`], ["WIKI_MODEL_ROOTS", `${ROT},/tmp/wikis/c`]);
  const r = vakt(appYaml, { melosys: mcp({ "wiki-sok": WIKI_SOK }) });
  expect(r.kode).toBe(0);
});

test("en wiki-sok-server uten argumenter: feiler på roten", () => {
  const r = vakt(MED_BASE, { melosys: mcp({ "wiki-sok": { command: "bun" } }) });
  expect(r.kode).toBe(1);
  expect(r.ut).toContain("has no root argument");
});

test("den ekte nais/app.yaml og bots/melosys/.mcp.json: består", () => {
  const rot = path.join(import.meta.dir, "..");
  const r = vakt(readFileSync(path.join(rot, "nais", "app.yaml"), "utf8"), {
    melosys: readFileSync(path.join(rot, "bots", "melosys", ".mcp.json"), "utf8"),
  });
  expect(r.ut).toContain("sets WIKI_READER_BASE_URL for the 1 wiki-sok server(s)");
  expect(r.kode).toBe(0);
});

test("kommentar etter navnet og etter en rotliste uten anførselstegn: består", () => {
  const appYaml =
    'spec:\n  env:\n    - name: WIKI_READER_BASE_URL # lenkebasen\n      value: "{{ ingress }}"\n' +
    `    - name: WIKI_READONLY_ROOTS\n      value: ${ROT} # fagwikien\n    - name: WIKI_MODEL_ROOTS\n      value: ${ROT}\n`;
  const r = vakt(appYaml, { melosys: mcp({ "wiki-sok": WIKI_SOK }) });
  expect(r.ut).toContain("both root lists hold their roots");
  expect(r.kode).toBe(0);
});

// Serveren tjener process.argv[2]: argumentet rett etter skriptet, ikke det siste.
test.each([
  ["et ekstra argument etter roten", ["/app/nais-skanner/build/wiki-sok.ts", ROT, "/tmp/wikis/annen"]],
  ["skriptet etter `run`", ["run", "/app/nais-skanner/build/wiki-sok.ts", ROT]],
])("roten er argumentet etter wiki-sok.ts, med %s: består", (_, args) => {
  const r = vakt(MED_BASE, { melosys: mcp({ "wiki-sok": { command: "bun", args } }) });
  expect(r.ut).toContain(`on root ${ROT}`);
  expect(r.kode).toBe(0);
});

test("en rot som ikke står i listene, foran en som gjør det: feiler på den første", () => {
  const args = ["/app/nais-skanner/build/wiki-sok.ts", "/tmp/wikis/annen", ROT];
  const r = vakt(MED_BASE, { melosys: mcp({ "wiki-sok": { command: "bun", args } }) });
  expect(r.kode).toBe(1);
  expect(r.ut).toContain("root /tmp/wikis/annen of wiki-sok server");
});

// Hver verdi her gir `ugyldig` fra lenkebase, så verktøyet ville svart med feil på hvert kall.
test.each([
  ["mellomrom og en kommentar inne i anførselstegnene", "https://melosys-muninn.ansatt.nav.no # base"],
  ["mellomrom i vertsnavnet", "https://x y"],
  ["mellomrom i stien", "https://x.no/a b"],
  ["tabulator", "https://x.no/a\tb"],
  ["? etter vertsnavnet", "https://x.no?a"],
  ["? i stien", "https://x.no/a?b"],
  ["# etter vertsnavnet", "https://x.no#a"],
  ["# i stien", "https://x.no/a#b"],
  ["brukernavn", "https://u@x.no"],
  ["brukernavn og passord", "https://u:p@x.no"],
  ["port over 65535", "https://x.no:99999"],
  ["et tall som siste ledd i vertsnavnet", "https://x.256"],
  ["ugyldig punycode", "https://xn--a.com"],
  ["ingen vert", "https://"],
])("WIKI_READER_BASE_URL med %s: feiler", (_, verdi) => {
  expect(lenkebase({ WIKI_READER_BASE_URL: verdi })).toBe("ugyldig");
  const r = vakt(env(["WIKI_READER_BASE_URL", `"${verdi}"`], ...RØTTER), { melosys: mcp({ "wiki-sok": WIKI_SOK }) });
  expect(r.kode).toBe(1);
  expect(r.ut).toContain("nais/app.yaml sets no WIKI_READER_BASE_URL");
});

// I anførselstegn blir `\t` en tabulator i poden; steget tolker ikke escape-sekvenser og godtar derfor ingen `\`.
test("WIKI_READER_BASE_URL med en escape-sekvens i anførselstegn: feiler", () => {
  const r = vakt(env(["WIKI_READER_BASE_URL", '"https://x.no/a\\tb"'], ...RØTTER), { melosys: mcp({ "wiki-sok": WIKI_SOK }) });
  expect(r.kode).toBe(1);
  expect(r.ut).toContain("nais/app.yaml sets no WIKI_READER_BASE_URL");
});

test("WIKI_READER_BASE_URL med http i stedet for https: feiler", () => {
  const r = vakt(env(["WIKI_READER_BASE_URL", '"http://melosys-muninn.ansatt.nav.no"'], ...RØTTER), { melosys: mcp({ "wiki-sok": WIKI_SOK }) });
  expect(r.kode).toBe(1);
  expect(r.ut).toContain("nais/app.yaml sets no WIKI_READER_BASE_URL");
});

test.each(["https://melosys-muninn.ansatt.nav.no/", "https://x.no:8443/wiki/", "https://x.no:65535", "https://x.no/a@b"])(
  "WIKI_READER_BASE_URL %s: består",
  (verdi) => {
    expect(lenkebase({ WIKI_READER_BASE_URL: verdi })).not.toBe("ugyldig");
    const r = vakt(env(["WIKI_READER_BASE_URL", `"${verdi}"`], ...RØTTER), { melosys: mcp({ "wiki-sok": WIKI_SOK }) });
    expect(r.ut).toContain("sets WIKI_READER_BASE_URL for the 1 wiki-sok server(s)");
    expect(r.kode).toBe(0);
  },
);

// Kubernetes bruker den siste av to oppføringer med samme navn; steget leste den første.
test.each([
  ["WIKI_READER_BASE_URL", env(["WIKI_READER_BASE_URL", '"https://melosys-muninn.ansatt.nav.no"'], ...RØTTER, ["WIKI_READER_BASE_URL", '""'])],
  ["WIKI_MODEL_ROOTS", env(BASE, ...RØTTER, ["WIKI_MODEL_ROOTS", '"/tmp/wikis/annen"'])],
  ["WIKI_READONLY_ROOTS", env(BASE, ...RØTTER, ["WIKI_READONLY_ROOTS", '"/tmp/wikis/annen"'])],
])("to oppføringer med navnet %s i app.yaml: feiler", (navn, appYaml) => {
  const r = vakt(appYaml, { melosys: mcp({ "wiki-sok": WIKI_SOK }) });
  expect(r.kode).toBe(1);
  expect(r.ut).toContain(`more than one env entry named ${navn}`);
});

const iBlokk = (indikator: string) =>
  `spec:\n  env:\n    - name: LOG_DIR\n      value: ${indikator}\n        - name: WIKI_READER_BASE_URL\n          value: "https://melosys-muninn.ansatt.nav.no"\n${env(...RØTTER).slice("spec:\n  env:\n".length)}`;
test.each(["|", ">", "|-", ">+ # kommentar"])("WIKI_READER_BASE_URL bare inne i en annen oppførings blokkverdi %s: feiler", (indikator) => {
  const r = vakt(iBlokk(indikator), { melosys: mcp({ "wiki-sok": WIKI_SOK }) });
  expect(r.kode).toBe(1);
  expect(r.ut).toContain("nais/app.yaml sets no WIKI_READER_BASE_URL");
});

test("oppføringer etter en blokkverdi leses, og navnet inne i blokken teller ikke som en ekstra oppføring: består", () => {
  const appYaml =
    `spec:\n  env:\n    - name: LOG_DIR\n      value: |\n        - name: WIKI_READER_BASE_URL\n          value: ""\n\n        # tom linje og kommentar over er en del av blokken\n` +
    env(BASE, ...RØTTER).slice("spec:\n  env:\n".length);
  const r = vakt(appYaml, { melosys: mcp({ "wiki-sok": WIKI_SOK }) });
  expect(r.ut).toContain("both root lists hold their roots");
  expect(r.kode).toBe(0);
});

test("en kommentarlinje med mindre innrykk mellom navnet og verdien: består", () => {
  const appYaml =
    'spec:\n  env:\n    - name: WIKI_READER_BASE_URL\n  # lenkebasen\n      value: "{{ ingress }}"\n' + env(...RØTTER).slice("spec:\n  env:\n".length);
  const r = vakt(appYaml, { melosys: mcp({ "wiki-sok": WIKI_SOK }) });
  expect(r.ut).toContain("both root lists hold their roots");
  expect(r.kode).toBe(0);
});

test("en linje i oppføringen som inneholder value: uten å være value-nøkkelen, leses ikke som verdien: består", () => {
  const appYaml =
    'spec:\n  env:\n    - name: WIKI_READER_BASE_URL\n      x-merknad: "value: settes fra ingress"\n      value: "{{ ingress }}"\n' +
    env(...RØTTER).slice("spec:\n  env:\n".length);
  const r = vakt(appYaml, { melosys: mcp({ "wiki-sok": WIKI_SOK }) });
  expect(r.ut).toContain("both root lists hold their roots");
  expect(r.kode).toBe(0);
});

test("en blokkverdi med mindre innrykk foran env-listen skjuler ikke oppføringene etter den: består", () => {
  const appYaml = `spec:\n  merknad: |\n    tekst\n${env(BASE, ...RØTTER).slice("spec:\n".length)}`;
  const r = vakt(appYaml, { melosys: mcp({ "wiki-sok": WIKI_SOK }) });
  expect(r.ut).toContain("both root lists hold their roots");
  expect(r.kode).toBe(0);
});
