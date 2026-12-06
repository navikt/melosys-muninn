/**
 * MCP-server over stdio for søk og lesing i fagwikien, startet av muninn fra
 * bots/melosys/.mcp.json som
 *   bun /app/nais-skanner/build/wiki-sok.ts /tmp/wikis/melosys-fagwiki
 *
 * muninn holder én klient per bot og server så lenge poden lever og kobler
 * aldri til på nytt, så serveren gjør ingenting ved oppstart, skriver ingenting
 * til stderr, åpner ingen socket, skriver ingen filer, og hver behandler fanger
 * sine egne feil. Reglene ligger i wiki-sok-kjerne.ts.
 */
import "./wiki-sok-env.ts";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { kallVerktøy, VERKTØY } from "./wiki-sok-kjerne.ts";

// En uhåndtert feil skal verken skrive til stderr eller drepe prosessen:
// muninn starter den ikke igjen.
process.on("uncaughtException", () => {});
process.on("unhandledRejection", () => {});

const rot = process.argv[2];

const server = new Server({ name: "wiki-sok", version: "1.0.0" }, { capabilities: { tools: {} } });

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: VERKTØY.map((v) => ({ name: v.name, description: v.description, inputSchema: v.inputSchema })),
}));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const svar = kallVerktøy(rot, process.env, req.params.name, req.params.arguments);
  return { content: [{ type: "text" as const, text: svar.tekst }], isError: svar.feil };
});

server.connect(new StdioServerTransport()).catch(() => {});
