/**
 * Sjekker wiki-sok-serveren slik den ligger i imaget. Kalles av
 * scripts/wiki-sok-bildesjekk.sh under `docker run --read-only` med /tmp som
 * tmpfs, og kan kjøres lokalt med miljøvariablene under.
 *
 *   WIKI_SOK_SERVER    serverfilen (standard /app/nais-skanner/build/wiki-sok.ts)
 *   MUNINN_APP         muninn-katalogen (standard /app)
 *   WIKI_SOK_MCP_JSON  .mcp.json som leses (standard $MUNINN_APP/bots/melosys/.mcp.json)
 *   WIKI_SOK_KOBLER    modulen med connectToServer (standard $MUNINN_APP/src/ai/mcp-tool-caller.ts)
 *   WIKI_SOK_ROT       roten som fylles med syntetiske sider (standard en ny mappe under tmpdir())
 *   WIKI_SOK_DELER     «server», «kobling» eller begge, kommaseparert (standard begge)
 *
 * Del «server» starter serveren direkte over stdio med JSON-RPC: tools/list,
 * avvisning av stier ut av roten, lesing av en side, og avvisning av roten når
 * WIKI_MODEL_ROOTS mangler. Del «kobling» starter serveren gjennom muninns
 * connectToServer med command, args og env fra .mcp.json, slik poden gjør, med
 * WIKI_MODEL_ROOTS, WIKI_READONLY_ROOTS og WIKI_READER_BASE_URL satt i
 * prosessens miljø slik nais/app.yaml setter dem i poden. Står det ingen
 * wiki-sok-server der ennå, skrives det at delen hoppes over.
 */
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { lagFixtur, sideNavn, SØKEORD } from "./wiki-sok-fixtur.ts";
import { AVVIST_ROT, AVVIST_STI } from "./wiki-sok-kjerne.ts";

const MUNINN_APP = process.env.MUNINN_APP || "/app";
const SERVER = process.env.WIKI_SOK_SERVER || "/app/nais-skanner/build/wiki-sok.ts";
const MCP_JSON = process.env.WIKI_SOK_MCP_JSON || path.join(MUNINN_APP, "bots/melosys/.mcp.json");
const KOBLER = process.env.WIKI_SOK_KOBLER || path.join(MUNINN_APP, "src/ai/mcp-tool-caller.ts");
const DELER = new Set((process.env.WIKI_SOK_DELER || "server,kobling").split(",").map((s) => s.trim()));
const SIDE = sideNavn(25).relPath;
const LENKEBASE = "https://bildesjekk.invalid";

export interface McpOppføring {
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  type?: string;
}

/** Serveren i .mcp.json som starter wiki-sok.ts, eller null når ingen gjør det. */
export function finnWikiSok(mcp: unknown): { navn: string; oppføring: McpOppføring } | null {
  const servere = (mcp as { mcpServers?: Record<string, McpOppføring> } | null)?.mcpServers ?? {};
  for (const [navn, oppføring] of Object.entries(servere)) {
    if (navn === "wiki-sok" || (oppføring.args ?? []).some((a) => /(^|\/)wiki-sok\.ts$/.test(a))) return { navn, oppføring };
  }
  return null;
}

function feil(melding: string): never {
  console.log(`FEIL: ${melding}`);
  process.exit(1);
}

function ok(melding: string) {
  console.log(`ok: ${melding}`);
}

type Svar = { result?: { tools?: { name: string; inputSchema: Record<string, unknown> }[]; content?: { text: string }[] }; error?: unknown };

/** En minimal JSON-RPC-klient over stdio, så delen «server» ikke trenger SDK-en. */
async function medServer<T>(rot: string, env: Record<string, string>, arbeid: (kall: (method: string, params?: unknown) => Promise<Svar>) => Promise<T>): Promise<T> {
  const barn = Bun.spawn([process.execPath, SERVER, rot], { env, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  const ventende = new Map<number, (s: Svar) => void>();
  let buffer = "";
  const leser = (async () => {
    const dekoder = new TextDecoder();
    for await (const bit of barn.stdout) {
      buffer += dekoder.decode(bit, { stream: true });
      let n: number;
      while ((n = buffer.indexOf("\n")) !== -1) {
        const linje = buffer.slice(0, n).trim();
        buffer = buffer.slice(n + 1);
        if (!linje) continue;
        const melding = JSON.parse(linje) as Svar & { id?: number };
        if (typeof melding.id === "number") ventende.get(melding.id)?.(melding);
      }
    }
  })();
  let id = 0;
  const send = (m: unknown) => {
    barn.stdin.write(`${JSON.stringify(m)}\n`);
    barn.stdin.flush();
  };
  const kall = (method: string, params?: unknown) =>
    new Promise<Svar>((resolve, reject) => {
      const mitt = ++id;
      const tid = setTimeout(() => reject(new Error(`${method} fikk ikke svar innen 15 s`)), 15_000);
      ventende.set(mitt, (s) => {
        clearTimeout(tid);
        resolve(s);
      });
      send({ jsonrpc: "2.0", id: mitt, method, params });
    });
  try {
    const init = await kall("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "bildesjekk", version: "1" } });
    if (!init.result) feil(`initialize svarte ikke: ${JSON.stringify(init)}`);
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    return await arbeid(kall);
  } finally {
    barn.stdin.end();
    barn.kill();
    await barn.exited;
    await leser.catch(() => {});
    const stderr = await new Response(barn.stderr).text();
    if (stderr.trim()) feil(`serveren skrev til stderr: ${stderr.slice(0, 500)}`);
  }
}

const tekst = (s: Svar) => s.result?.content?.map((c) => c.text).join("\n") ?? JSON.stringify(s);

async function delServer(rot: string) {
  if (!existsSync(SERVER)) feil(`${SERVER} finnes ikke`);
  const begge = { WIKI_MODEL_ROOTS: rot, WIKI_READONLY_ROOTS: rot };
  await medServer(rot, begge, async (kall) => {
    const liste = await kall("tools/list");
    const navn = liste.result?.tools?.map((t) => t.name) ?? [];
    if (navn.join(",") !== "fagwiki_sok,fagwiki_les") feil(`tools/list ga ${JSON.stringify(navn)}`);
    for (const t of liste.result!.tools!) {
      const nøkler = Object.keys(t.inputSchema).sort().join(",");
      if (nøkler !== "properties,required,type") feil(`${t.name} har skjemanøklene ${nøkler}`);
    }
    ok("tools/list viser fagwiki_sok og fagwiki_les med håndskrevne skjemaer");
    for (const relPath of ["../../../app/nais-entrypoint.ts", "/app/nais-entrypoint.ts"]) {
      const s = tekst(await kall("tools/call", { name: "fagwiki_les", arguments: { relPath } }));
      if (s !== AVVIST_STI) feil(`${relPath} ble ikke avvist: ${s.slice(0, 300)}`);
      ok(`${relPath} avvises`);
    }
    const lest = tekst(await kall("tools/call", { name: "fagwiki_les", arguments: { relPath: SIDE } }));
    if (!lest.includes(SØKEORD)) feil(`${SIDE} ble ikke lest: ${lest.slice(0, 300)}`);
    ok(`${SIDE} leses`);
    const søkt = tekst(await kall("tools/call", { name: "fagwiki_sok", arguments: { tekst: SØKEORD } }));
    if (!søkt.startsWith("4 treff")) feil(`søket ga ikke 4 treff: ${søkt.slice(0, 300)}`);
    ok("søket finner det sådde ordet");
  });
  await medServer(rot, { WIKI_READONLY_ROOTS: rot }, async (kall) => {
    const s = tekst(await kall("tools/call", { name: "fagwiki_sok", arguments: { tekst: SØKEORD } }));
    if (s !== AVVIST_ROT) feil(`roten ble ikke avvist uten WIKI_MODEL_ROOTS: ${s.slice(0, 300)}`);
    ok("uten WIKI_MODEL_ROOTS avvises roten");
  });
}

async function delKobling() {
  const funnet = finnWikiSok(JSON.parse(readFileSync(MCP_JSON, "utf8")));
  if (!funnet) {
    console.log(`hopper over: ${MCP_JSON} har ingen wiki-sok-server ennå`);
    return;
  }
  const { navn, oppføring } = funnet;
  const rot = oppføring.args?.at(-1);
  if (!rot) feil(`${navn} i ${MCP_JSON} har ingen rot som siste argument`);
  lagFixtur(rot);
  // Som i poden: de tre verdiene kommer fra nais/app.yaml, og connectToServer gir
  // serveren prosessens miljø med .mcp.json-oppføringens env over.
  process.env.WIKI_MODEL_ROOTS = rot;
  process.env.WIKI_READONLY_ROOTS = rot;
  process.env.WIKI_READER_BASE_URL = LENKEBASE;
  const kobler = (await import(KOBLER)) as {
    connectToServer: (bot: string, server: string, cfg: McpOppføring, botDir?: string) => Promise<{ tools: { name: string }[] }>;
    callTool: (bot: string, server: string, tool: string, args: Record<string, unknown>) => Promise<unknown>;
    disconnectAll: () => Promise<void>;
  };
  try {
    const { tools } = await kobler.connectToServer("melosys", navn, oppføring, path.dirname(MCP_JSON));
    const navnene = tools.map((t) => t.name).join(",");
    if (navnene !== "fagwiki_sok,fagwiki_les") feil(`connectToServer ga verktøyene ${navnene}`);
    ok(`connectToServer starter ${navn} fra .mcp.json og får fagwiki_sok og fagwiki_les`);
    const svar = (await kobler.callTool("melosys", navn, "fagwiki_les", { relPath: SIDE })) as Svar["result"];
    const lest = svar?.content?.map((c) => c.text).join("\n") ?? "";
    if (!lest.includes(SØKEORD)) feil(`fagwiki_les gjennom connectToServer leste ikke ${SIDE}: ${lest.slice(0, 300)}`);
    ok(`fagwiki_les gjennom connectToServer leser ${SIDE}`);
    if (!lest.includes(`\nlenke: ${LENKEBASE}/wiki?`)) feil(`fagwiki_les gjennom connectToServer ga ingen lenke med ${LENKEBASE}: ${lest.slice(0, 300)}`);
    ok(`lenken begynner med WIKI_READER_BASE_URL fra miljøet`);
  } finally {
    await kobler.disconnectAll();
  }
}

if (import.meta.main) {
  try {
    if (DELER.has("server")) {
      // En ny mappe fra mkdtemp, ikke en fast sti under /tmp som en annen bruker kan ha laget først.
      const rot = process.env.WIKI_SOK_ROT || path.join(mkdtempSync(path.join(tmpdir(), "wiki-sok-bildesjekk-")), "melosys-fagwiki");
      lagFixtur(rot);
      await delServer(rot);
    }
    if (DELER.has("kobling")) await delKobling();
    console.log("wiki-sok-sjekken besto");
    process.exit(0);
  } catch (e) {
    feil(e instanceof Error ? e.message : String(e));
  }
}
