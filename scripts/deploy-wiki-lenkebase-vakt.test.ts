// Kjører `run:`-kroppen til deploy.yml-steget som krever WIKI_READER_BASE_URL i
// app.yaml når en bot kjører wiki-sok, mot syntetiske app.yaml og .mcp.json,
// så vakten testes slik den står i arbeidsflyten og ikke som en avskrift.
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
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

const MED_BASE = 'spec:\n  env:\n    - name: WIKI_READER_BASE_URL\n      value: "https://melosys-muninn.ansatt.nav.no"\n';
const UTEN_BASE = "spec:\n  env:\n    - name: LOG_DIR\n      value: none\n";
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
