// Delen «kobling» i build/wiki-sok-bildesjekk.ts, med en falsk connectToServer
// som svarer med kjernen i stedet for å starte serveren: dette repoet har ikke
// MCP-SDK-en. Den ekte kjøringen gjennom muninns connectToServer skjer i
// imaget (scripts/wiki-sok-bildesjekk.sh).
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { finnWikiSok } from "./wiki-sok-bildesjekk.ts";

const tmp = realpathSync(mkdtempSync(path.join(tmpdir(), "wiki-sok-bilde-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const ROT = path.join(tmp, "wikis", "melosys-fagwiki");
const PROBE = path.join(import.meta.dir, "wiki-sok-bildesjekk.ts");
const KOBLER = path.join(tmp, "falsk-kobler.ts");
const LOGG = path.join(tmp, "kobler-logg.json");

writeFileSync(
  KOBLER,
  `import { writeFileSync } from "node:fs";
import { les, VERKTØY } from ${JSON.stringify(path.join(import.meta.dir, "wiki-sok-kjerne.ts"))};
let cfg;
export async function connectToServer(bot, server, c, botDir) {
  cfg = c;
  writeFileSync(process.env.KOBLER_LOGG, JSON.stringify({ bot, server, c, botDir }));
  return { tools: VERKTØY.map((v) => ({ name: v.name })) };
}
// Miljøet som muninns connectToServer gir serveren: prosessens, med oppføringens env over.
export async function callTool(bot, server, tool, args) {
  return { content: [{ type: "text", text: les(cfg.args.at(-1), { ...process.env, ...(cfg.env ?? {}) }, args).tekst }] };
}
export async function disconnectAll() {}
`,
);

const oppføring = (env: Record<string, string>) => ({
  command: "bun",
  args: ["/app/nais-skanner/build/wiki-sok.ts", ROT],
  env,
});

function kjør(mcp: unknown) {
  const fil = path.join(tmp, `mcp-${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(fil, JSON.stringify(mcp));
  rmSync(LOGG, { force: true });
  const r = Bun.spawnSync([process.execPath, PROBE], {
    env: { ...process.env, WIKI_SOK_DELER: "kobling", WIKI_SOK_MCP_JSON: fil, WIKI_SOK_KOBLER: KOBLER, KOBLER_LOGG: LOGG },
  });
  return { kode: r.exitCode, ut: r.stdout.toString(), fil };
}

describe("finnWikiSok", () => {
  test("finner serveren på navnet eller på wiki-sok.ts i args", () => {
    expect(finnWikiSok({ mcpServers: { "wiki-sok": { command: "bun" } } })?.navn).toBe("wiki-sok");
    expect(finnWikiSok({ mcpServers: { annen: { args: ["x"] }, fagwiki: { args: ["/app/nais-skanner/build/wiki-sok.ts", "/tmp/w"] } } })?.navn).toBe("fagwiki");
  });
  test("gir null når ingen server starter wiki-sok.ts", () => {
    expect(finnWikiSok({ mcpServers: {} })).toBeNull();
    expect(finnWikiSok({ mcpServers: { annen: { args: ["/app/ikke-wiki-sok.tsx"] } } })).toBeNull();
    expect(finnWikiSok(null)).toBeNull();
  });
});

describe("delen «kobling»", () => {
  test("hopper over og består når .mcp.json ikke har noen wiki-sok-server", () => {
    const r = kjør({ mcpServers: {} });
    expect(r.kode).toBe(0);
    expect(r.ut).toContain("hopper over");
  });

  test("starter serveren med command, args og env fra .mcp.json uendret, og leser en side med absolutt lenke", () => {
    const env = { DB_PASSWORD: "", AZURE_APP_CLIENT_SECRET: "" };
    const r = kjør({ mcpServers: { "wiki-sok": oppføring(env) } });
    expect(r.ut).toContain("fagwiki_les gjennom connectToServer leser");
    expect(r.ut).toContain("lenken begynner med WIKI_READER_BASE_URL");
    expect(r.kode).toBe(0);
    const logg = JSON.parse(readFileSync(LOGG, "utf8"));
    expect(logg).toEqual({ bot: "melosys", server: "wiki-sok", c: oppføring(env), botDir: path.dirname(r.fil) });
  });

  test("feiler når env i .mcp.json blanker WIKI_MODEL_ROOTS fra poden", () => {
    const r = kjør({ mcpServers: { "wiki-sok": oppføring({ WIKI_MODEL_ROOTS: "" }) } });
    expect(r.kode).toBe(1);
    expect(r.ut).toContain("FEIL: fagwiki_les gjennom connectToServer leste ikke");
  });

  test("feiler når env i .mcp.json gir en annen lenkebase enn poden", () => {
    const r = kjør({ mcpServers: { "wiki-sok": oppføring({ WIKI_READER_BASE_URL: "https://annen.vert" }) } });
    expect(r.kode).toBe(1);
    expect(r.ut).toContain("ga ingen lenke med");
  });
});
