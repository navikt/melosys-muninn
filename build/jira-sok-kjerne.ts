/**
 * De to verktøyene i jira-sok, og MCP-svarene rundt dem. Alt som går ut, er
 * gjennom `vask`, som fjerner identnumre publiseringen kan ha sluppet gjennom.
 * Sakene er vasket allerede når filen leses (jira-sok-hent.ts), så et utdrag
 * ikke kan kutte et nummer i to og skjule det for vasken her.
 *
 * MCP over HTTP uten økter: hvert kall er én POST med ett JSON-svar. Klienten
 * trenger ikke noe mer, og da kan poden starte på nytt uten at noen økt går tapt.
 */
import { harIdentnummer, maskerIdentnumre } from "./identnummer.ts";
import { DAG, type Sak, SAKSNØKKEL } from "./jira-fil.ts";
import { finnSaker, type Indeks, ordene, ordvekt } from "./jira-sok-indeks.ts";
import { kutt } from "./wiki-sok-kjerne.ts";

export const STANDARD_TREFF = 10;
export const MAKS_TREFF = 25;
export const MAKS_SVARTEGN = 30_000;
/** Flere ord enn dette i søketeksten brukes ikke. */
export const MAKS_SØKEORD = 30;
const MAKS_UTDRAG = 300;
const MAKS_EKKO = 100;

export const IKKE_LASTET = "Jira-sakene er ikke lastet, så søket kan ikke svare nå. Si at du ikke fikk slått opp i Jira.";
export const SKJULT_LINJE = "[linjen er skjult: den kan inneholde et fødselsnummer]";
export const SKJULT_SVAR = "Svaret er skjult fordi det kan inneholde et fødselsnummer.";

export const VERKTØY = [
  {
    name: "jira_sok",
    description:
      "Søk i Melosys-teamets Jira-saker (prosjekt MELOSYS): historier, feil, oppgaver og epicer med kommentarer. " +
      "Bruk det for å finne hvorfor noe ble laget eller endret, hva som ble bestemt, og om en feil er kjent. " +
      "Gir nøkkel, tittel, status, dato, lenke og et utdrag for hver sak. Les saken med jira_les før du svarer på noe om innholdet.",
    inputSchema: {
      type: "object",
      properties: {
        tekst: { type: "string", description: "Det du leter etter, med ordene som trolig står i saken. En saksnøkkel går rett til saken. Kan utelates når et filter er satt." },
        status: { type: "string", description: "Bare saker med denne statusen, for eksempel «Ferdig»." },
        epic: { type: "string", description: "Bare saker i denne epicen: nøkkelen eller noe av tittelen." },
        endret_etter: { type: "string", description: "Bare saker som er endret denne dagen eller senere, YYYY-MM-DD." },
        maks: { type: "integer", minimum: 1, maximum: MAKS_TREFF, description: `Antall saker, vanligvis ${STANDARD_TREFF}.` },
      },
      additionalProperties: false,
    },
  },
  {
    name: "jira_les",
    description: "Les én Jira-sak med beskrivelse og kommentarer.",
    inputSchema: {
      type: "object",
      properties: { sak: { type: "string", description: "Saksnøkkelen, for eksempel MELOSYS-123." } },
      required: ["sak"],
      additionalProperties: false,
    },
  },
] as const;

export interface Verktøysvar {
  tekst: string;
  feil: boolean;
  /** Sakene svaret bygger på, til loggen. */
  saker: string[];
}

const lenke = (sak: string) => `https://nav.atlassian.net/browse/${sak}`;
const feil = (tekst: string): Verktøysvar => ({ tekst, feil: true, saker: [] });
const kopi = (i: Indeks) => `Kopien av Jira har endringer til og med ${i.sisteEndring}. Nyere endringer er ikke med.`;

function hode(s: Sak): string {
  const epic = s.epic || s.epicTittel ? ` · epic ${[s.epic, s.epicTittel].filter(Boolean).join(" ")}` : "";
  return `${s.sak}: ${s.tittel}\n  ${s.status} · ${s.type} · sist endret ${s.endret}${epic}\n  ${lenke(s.sak)}`;
}

/** Linjen i saken med flest av søkeordene. */
function utdrag(s: Sak, søkeord: string[]): string {
  let best = "";
  let flest = 0;
  for (const linje of s.tekst.split("\n")) {
    // Overskrifter, og linjen med lenke til epicen, sier det samme som toppen av treffet.
    if (linje.startsWith("#") || linje.startsWith("**Epic:**")) continue;
    const her = ordene(linje);
    const antall = søkeord.filter((o) => her.some((h) => ordvekt(o, h) > 0)).length;
    if (antall > flest) [best, flest] = [linje.trim(), antall];
  }
  return best ? `\n  «${kutt(best, MAKS_UTDRAG)}»` : "";
}

function sok(indeks: Indeks, a: Record<string, unknown>): Verktøysvar {
  for (const f of ["tekst", "status", "epic", "endret_etter"]) {
    if (a[f] !== undefined && typeof a[f] !== "string") return feil(`«${f}» må være tekst.`);
  }
  const felt = (navn: string) => ((a[navn] as string | undefined) ?? "").trim();
  const tekst = felt("tekst");
  const [status, epic, etter] = [felt("status").toLowerCase(), felt("epic").toLowerCase(), felt("endret_etter")];
  if (!tekst && !status && !epic && !etter) return feil("Oppgi «tekst» eller minst ett filter.");
  if (etter && !DAG.test(etter)) return feil("«endret_etter» må være en dato på formen YYYY-MM-DD.");
  if (status && !indeks.statuser.some((s) => s.toLowerCase() === status)) {
    return feil(`Ingen saker har den statusen. Statusene er: ${indeks.statuser.join(", ")}.`);
  }
  const maks = a.maks === undefined ? STANDARD_TREFF : a.maks;
  if (typeof maks !== "number" || !Number.isInteger(maks) || maks < 1 || maks > MAKS_TREFF) return feil(`«maks» må være et heltall fra 1 til ${MAKS_TREFF}.`);

  const filter = (s: Sak) =>
    (!status || s.status.toLowerCase() === status) &&
    (!epic || s.epic?.toLowerCase() === epic || (s.epicTittel ?? "").toLowerCase().includes(epic)) &&
    (!etter || s.endret >= etter);

  // Saksnøkler i teksten står først, også når de ikke går gjennom filteret: de er spurt etter ved navn.
  const nøkler = [...new Set((tekst.match(/\bMELOSYS-\d+\b/gi) ?? []).map((n) => n.toUpperCase()))];
  const navngitte = nøkler.filter((n) => indeks.nummer.has(n)).map((n) => indeks.saker[indeks.nummer.get(n)!]!);
  const mangler = nøkler.filter((n) => !indeks.nummer.has(n));
  const alleOrd = [...new Set(ordene(tekst.replace(/\bMELOSYS-\d+\b/gi, " ")))];
  const søkeord = alleOrd.slice(0, MAKS_SØKEORD);
  let funnet: Sak[];
  if (søkeord.length > 0) funnet = finnSaker(indeks, søkeord, filter).map((t) => t.sak);
  else if (tekst && nøkler.length === 0) return feil("Teksten har ingen søkbare ord. Bruk ord som trolig står i saken.");
  else if (nøkler.length > 0) funnet = [];
  else funnet = indeks.saker.filter(filter).sort((x, y) => (x.endret < y.endret ? 1 : x.endret > y.endret ? -1 : 0));
  const alle = [...navngitte, ...funnet.filter((s) => !navngitte.includes(s))];

  const merknader = [
    ...(mangler.length > 0 ? [`${kutt(mangler.join(", "), MAKS_EKKO)} finnes ikke i kopien.`] : []),
    ...(alleOrd.length > MAKS_SØKEORD ? [`Bare de ${MAKS_SØKEORD} første søkeordene ble brukt.`] : []),
    kopi(indeks),
  ].join(" ");
  if (alle.length === 0) return { tekst: `Ingen saker funnet. ${merknader}`, feil: false, saker: [] };
  const viste = alle.slice(0, maks);
  const rekkefølge =
    alle.length === navngitte.length ? "i den rekkefølgen du nevnte dem"
    : navngitte.length > 0 ? "sakene du nevnte først, så de beste"
    : søkeord.length > 0 ? "de beste først"
    : "de sist endrede først";
  const topp = `${alle.length === 1 ? "1 sak" : `${alle.length} saker, viser ${viste.length}, ${rekkefølge}`}. ${merknader}`;
  return {
    tekst: [topp, ...viste.map((s) => hode(s) + utdrag(s, søkeord))].join("\n\n"),
    feil: false,
    saker: viste.map((s) => s.sak),
  };
}

function les(indeks: Indeks, a: Record<string, unknown>): Verktøysvar {
  const sak = typeof a.sak === "string" ? a.sak.trim().toUpperCase() : "";
  if (!SAKSNØKKEL.test(sak)) return feil("Oppgi «sak» som en saksnøkkel, for eksempel MELOSYS-123.");
  const i = indeks.nummer.get(sak);
  if (i === undefined) {
    return { tekst: `${sak} finnes ikke i kopien. Saken kan være ny, eller utelatt fordi den er gammel eller nesten tom. ${kopi(indeks)}`, feil: false, saker: [] };
  }
  const s = indeks.saker[i]!;
  return { tekst: `${hode(s)}\n\n${kopi(indeks)}\n\n${s.tekst}`, feil: false, saker: [sak] };
}

/** Kjører verktøyet. `null` når navnet er ukjent. */
export function kallVerktøy(indeks: Indeks | null, navn: unknown, args: unknown): Verktøysvar | null {
  const verktøy = VERKTØY.find((v) => v.name === navn);
  if (!verktøy) return null;
  const a = (args ?? {}) as Record<string, unknown>;
  if (typeof a !== "object" || Array.isArray(a)) return feil("Argumentene må være et objekt.");
  const ukjente = Object.keys(a).filter((k) => !(k in verktøy.inputSchema.properties));
  if (ukjente.length > 0) return feil(`Ukjent argument. ${verktøy.name} tar ${Object.keys(verktøy.inputSchema.properties).join(", ")}.`);
  if (!indeks) return feil(IKKE_LASTET);
  return verktøy.name === "jira_sok" ? sok(indeks, a) : les(indeks, a);
}

/**
 * Teksten uten identnumre, og hvor mange funn det var. Et nummer som er skrevet
 * slik at stedet ikke kan pekes ut, skjuler hele linjen, og hele teksten når det
 * er delt over flere linjer.
 */
export function vask(tekst: string): { tekst: string; antall: number } {
  const m = maskerIdentnumre(tekst);
  if (!harIdentnummer(m.tekst)) return m;
  let { antall } = m;
  const skjult = m.tekst.split("\n").map((l) => (harIdentnummer(l) ? (antall++, SKJULT_LINJE) : l)).join("\n");
  return harIdentnummer(skjult) ? { tekst: SKJULT_SVAR, antall: antall + 1 } : { tekst: skjult, antall };
}

// ── MCP ──────────────────────────────────────────────────────────

/** Nyeste først. En klient som ber om noe annet, får den nyeste og avgjør selv. */
export const PROTOKOLLER = ["2025-11-25", "2025-06-18"];

export type Logg = (nivå: "info" | "warn", melding: string, felt?: Record<string, unknown>) => void;

/** Svaret på én JSON-RPC-melding, eller null når meldingen ikke skal ha svar. Bare svaret på en ugyldig melding har tom id. */
export function svarPåMelding(melding: unknown, indeks: Indeks | null, logg: Logg): { id: unknown } | null {
  const rpcFeil = (id: unknown, code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });
  if (typeof melding !== "object" || melding === null || Array.isArray(melding)) return rpcFeil(null, -32600, "Forventet én JSON-RPC-melding");
  const { id, method, params } = melding as { id?: unknown; method?: unknown; params?: Record<string, unknown> };
  if (id !== undefined && typeof id !== "string" && !Number.isFinite(id)) return rpcFeil(null, -32600, "Meldingen har en ugyldig id");
  // Et svar fra klienten har id, men ikke method.
  if (method === undefined && id !== undefined) return null;
  if (typeof method !== "string") return rpcFeil(null, -32600, "Meldingen mangler method, eller den er ikke tekst");
  if (id === undefined) return null;
  const svar = (result: object) => ({ jsonrpc: "2.0", id, result });
  if (method === "initialize") {
    const ønsket = params?.protocolVersion;
    return svar({
      protocolVersion: PROTOKOLLER.includes(ønsket as string) ? ønsket : PROTOKOLLER[0],
      capabilities: { tools: {} },
      serverInfo: { name: "melosys-jira-sok", version: "1.0.0" },
    });
  }
  if (method === "ping") return svar({});
  if (method === "tools/list") return svar({ tools: VERKTØY });
  if (method !== "tools/call") return rpcFeil(id, -32601, "Ukjent metode");
  const r = kallVerktøy(indeks, params?.name, params?.arguments);
  if (!r) return rpcFeil(id, -32602, "Ukjent verktøy");
  const v = vask(r.tekst);
  if (v.antall > 0) logg("warn", "Fjernet identnummer fra et svar", { verktoy: params!.name, saker: r.saker, antall: v.antall });
  // Etter vasken: et kutt midt i et nummer ville skjult det for skanneren.
  const tekst = v.tekst.length > MAKS_SVARTEGN ? `${v.tekst.slice(0, MAKS_SVARTEGN)}\n\n[Svaret er kuttet.]` : v.tekst;
  return svar({ content: [{ type: "text", text: tekst }], isError: r.feil });
}
