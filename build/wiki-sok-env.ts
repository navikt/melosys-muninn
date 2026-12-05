/**
 * Første import i wiki-sok.ts. Fjerner alt fra process.env unntatt de to
 * rotlistene før MCP-SDK-en lastes: muninn gir serveren hele pod-miljøet sitt
 * (databaseadresse, nøkler), og serveren trenger bare listene.
 */
export const BEHOLDES = ["WIKI_MODEL_ROOTS", "WIKI_READONLY_ROOTS"] as const;

const behold = new Set<string>(BEHOLDES);
for (const navn of Object.keys(process.env)) {
  if (!behold.has(navn)) delete process.env[navn];
}
