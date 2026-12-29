/**
 * melosys-jira-sok: søk i Jira-sakene for melosys-boten, som MCP på /mcp.
 * Se docs/jira-sok.md.
 *
 * Miljøet: JIRA_SOK_BUCKET og JIRA_SOK_PROSJEKTNUMMER sier hvor filen ligger.
 * På egen maskin kan JIRA_SOK_FIL peke på en fil fra
 * `scripts/publiser-jira.ts --ut` i stedet.
 */
import { readFileSync } from "node:fs";
import { Kilde, lesIndeks } from "./jira-sok-hent.ts";
import type { Indeks } from "./jira-sok-indeks.ts";
import { type Logg, PROTOKOLLER, svarPåMelding } from "./jira-sok-kjerne.ts";

const MAKS_KALL_BYTE = 64 * 1024;

export interface Tilstand {
  readonly indeks: Indeks | null;
  readonly forsøkt: boolean;
}

export async function svar(req: Request, tilstand: Tilstand, logg: Logg): Promise<Response> {
  const sti = new URL(req.url).pathname;
  if (sti === "/api/live") return new Response("ok");
  if (sti === "/api/ready") return tilstand.forsøkt ? new Response("ok") : new Response("henter Jira-filen", { status: 503 });
  if (sti !== "/mcp") return new Response("finnes ikke", { status: 404 });
  if (req.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const versjon = req.headers.get("MCP-Protocol-Version");
  if (versjon !== null && !PROTOKOLLER.includes(versjon)) return new Response(`Serveren kan MCP ${PROTOKOLLER.join(" og ")}`, { status: 400 });
  let melding: unknown;
  try {
    melding = await req.json();
  } catch {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Ugyldig JSON" } }, { status: 400 });
  }
  const r = svarPåMelding(melding, tilstand.indeks, logg);
  if (r === null) return new Response(null, { status: 202 });
  return Response.json(r, { status: r.id === null ? 400 : 200 });
}

const logg: Logg = (level, message, felt = {}) => console.log(JSON.stringify({ level, message, ...felt }));

if (import.meta.main) {
  const { JIRA_SOK_FIL: fil, JIRA_SOK_BUCKET: bøtte, JIRA_SOK_PROSJEKTNUMMER: prosjektnummer } = process.env;
  let tilstand: Tilstand;
  if (fil) {
    tilstand = { indeks: lesIndeks(readFileSync(fil, "utf8"), logg), forsøkt: true };
  } else {
    if (!bøtte || !prosjektnummer) throw new Error("JIRA_SOK_BUCKET og JIRA_SOK_PROSJEKTNUMMER må være satt");
    const kilde = new Kilde({ bøtte, prosjektnummer, logg });
    const igjen = async () => void setTimeout(igjen, await kilde.sjekk());
    void igjen();
    tilstand = kilde;
  }
  const server = Bun.serve({
    hostname: "0.0.0.0",
    port: Number(process.env.PORT ?? 8080),
    maxRequestBodySize: MAKS_KALL_BYTE,
    fetch: (req) => svar(req, tilstand, logg),
    error: (e) => {
      logg("warn", "Uventet feil", { type: e.name });
      return new Response("feil", { status: 500 });
    },
  });
  // Som første prosess i imaget må serveren selv høre på stoppsignalet. Kall som er i gang, får svar først.
  process.on("SIGTERM", async () => {
    await Promise.race([server.stop(), Bun.sleep(5000)]);
    process.exit(0);
  });
  logg("info", "jira-sok lytter", { port: server.port });
}
