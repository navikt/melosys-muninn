import { describe, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { MASKE } from "./identnummer.ts";
import { lagNummer, lagNummer2032 } from "./identnummer-fixtur.ts";
import { JIRA_OBJEKT, type JiraFil, nyesteEndring, type Sak } from "./jira-fil.ts";
import { svar } from "./jira-sok.ts";
import { ETTER_FEIL_MS, INTERVALL_MS, Kilde, lesIndeks, MAKS_UTEN_LESING_MS } from "./jira-sok-hent.ts";
import { IKKE_LASTET, kallVerktøy, MAKS_SVARTEGN, SKJULT_LINJE, SKJULT_SVAR, vask } from "./jira-sok-kjerne.ts";

const FNR = lagNummer("150385");

const sak = (n: number, over: Partial<Sak> = {}): Sak => ({
  sak: `MELOSYS-${n}`, tittel: `Oppdiktet sak ${n}`, status: "Ferdig", type: "Oppgave", epic: null, epicTittel: null,
  etiketter: [], endret: `2026-01-${String(n).padStart(2, "0")}`, tekst: `# MELOSYS-${n}: Oppdiktet sak ${n}\n\nFylltekst.`, ...over,
});
const filMed = (saker: Sak[]): JiraFil => ({ versjon: 1, sisteEndring: nyesteEndring(saker), saker });

type Linje = { nivå: string; melding: string; felt?: Record<string, unknown> };
function logger() {
  const linjer: Linje[] = [];
  return { linjer, logg: (nivå: string, melding: string, felt?: Record<string, unknown>) => void linjer.push({ nivå, melding, felt }) };
}
const indeks = (saker: Sak[]) => lesIndeks(JSON.stringify(filMed(saker)), () => {});

const SAKER = [
  sak(1, { tittel: "Trekkspill i kantina", tekst: "Noen vil spille." }),
  sak(2, { status: "Avklare behov", epic: "MELOSYS-9", epicTittel: "Musikk på huset", tekst: "Linje om noe annet.\n**Epic:** trekkspill\n# trekkspill\nHer står trekkspill i teksten." }),
  sak(3, { epic: "MELOSYS-9", epicTittel: "Musikk på huset", tekst: "En fløyte og et storetrekkspillet." }),
  sak(4, { tekst: "Ingenting her." }),
  sak(9, { type: "Epic", tittel: "Musikk på huset", etiketter: ["samspill"] }),
];
const IX = indeks(SAKER);
const kall = (navn: string, args: unknown, ix = IX as typeof IX | null) => kallVerktøy(ix, navn, args)!;
const nøkler = (args: unknown) => kall("jira_sok", args).saker;

describe("jira_sok", () => {
  test("tittel veier mest, så hele ord i teksten, så ord inne i andre ord", () => {
    expect(nøkler({ tekst: "Hvor er trekkspillet?" })).toEqual(["MELOSYS-1", "MELOSYS-2", "MELOSYS-3"]);
  });

  test("treffet har tittel, status, type, dato, epic, lenke og linjen som passer best", () => {
    const { tekst, feil } = kall("jira_sok", { tekst: "trekkspill", status: "avklare BEHOV" });
    expect(feil).toBe(false);
    expect(tekst).toBe(
      "1 sak. Kopien av Jira har endringer til og med 2026-01-09. Nyere endringer er ikke med.\n\n" +
        "MELOSYS-2: Oppdiktet sak 2\n  Avklare behov · Oppgave · sist endret 2026-01-02 · epic MELOSYS-9 Musikk på huset\n" +
        "  https://nav.atlassian.net/browse/MELOSYS-2\n  «Her står trekkspill i teksten.»",
    );
  });

  test("et kort søkeord må være et helt ord, også i utdraget", () => {
    const ix = indeks([sak(1, { tekst: "Et europeisk kort.\nMelding fra EU om trekkspillene." })]);
    expect(kall("jira_sok", { tekst: "EU" }, ix).tekst).toEndWith("«Melding fra EU om trekkspillene.»");
    expect(kall("jira_sok", { tekst: "spill" }, ix).tekst).toEndWith("«Melding fra EU om trekkspillene.»");
    expect(kall("jira_sok", { tekst: "euro" }, ix).saker).toEqual([]);
  });

  test("filtrene kan brukes uten tekst, og gir de sist endrede først", () => {
    expect(nøkler({ epic: "melosys-9" })).toEqual(["MELOSYS-3", "MELOSYS-2"]);
    expect(nøkler({ epic: "musikk" })).toEqual(["MELOSYS-3", "MELOSYS-2"]);
    expect(nøkler({ status: "Ferdig", endret_etter: "2026-01-04" })).toEqual(["MELOSYS-9", "MELOSYS-4"]);
    expect(nøkler({ status: "Ferdig", maks: 1 })).toEqual(["MELOSYS-9"]);
  });

  test("en saksnøkkel går rett til saken, foran andre treff og uten hensyn til filter", () => {
    expect(nøkler({ tekst: "melosys-4" })).toEqual(["MELOSYS-4"]);
    expect(nøkler({ tekst: "MELOSYS-4 trekkspill", epic: "musikk" })).toEqual(["MELOSYS-4", "MELOSYS-2", "MELOSYS-3"]);
    expect(nøkler({ tekst: "MELOSYS-1 trekkspill" })).toEqual(["MELOSYS-1", "MELOSYS-2", "MELOSYS-3"]);
    const r = kall("jira_sok", { tekst: "MELOSYS-77" });
    expect([r.feil, r.tekst]).toEqual([false, expect.stringContaining("Ingen saker funnet. MELOSYS-77 finnes ikke i kopien.")]);
  });

  test("svaret sier hvilken rekkefølge sakene står i", () => {
    const topp = (args: unknown) => kall("jira_sok", args).tekst.split(". ")[0];
    expect(topp({ status: "ferdig" })).toBe("4 saker, viser 4, de sist endrede først");
    expect(topp({ tekst: "trekkspill" })).toBe("3 saker, viser 3, de beste først");
    expect(topp({ tekst: "MELOSYS-1 MELOSYS-4" })).toBe("2 saker, viser 2, i den rekkefølgen du nevnte dem");
    expect(topp({ tekst: "MELOSYS-4 trekkspill" })).toBe("4 saker, viser 4, sakene du nevnte først, så de beste");
    expect(topp({ tekst: "MELOSYS-9 MELOSYS-1 kantina" })).toBe("2 saker, viser 2, i den rekkefølgen du nevnte dem");
    expect(topp({ tekst: "MELOSYS-77 trekkspill" })).toBe("3 saker, viser 3, de beste først");
  });

  test("et helt ord veier mer enn det samme ordet inne i et annet", () => {
    expect(kall("jira_sok", { tekst: "avregning" }, indeks([sak(1, { tekst: "årsavregning her" }), sak(2, { tekst: "avregning her" })])).saker).toEqual(["MELOSYS-2", "MELOSYS-1"]);
  });

  test("et sjeldent ord veier mer enn et vanlig", () => {
    const saker = [1, 2, 3, 4, 5].map((n) => sak(n, { tekst: "kantine kantine" }));
    expect(kall("jira_sok", { tekst: "kantine fløyte" }, indeks([...saker, sak(6, { tekst: "fløyte og litt annet" })])).saker[0]).toBe("MELOSYS-6");
  });

  test("etiketter og tittelen på epicen er søkbare", () => {
    expect(nøkler({ tekst: "samspill" })).toEqual(["MELOSYS-9"]);
    expect(nøkler({ tekst: "musikk" })).toEqual(["MELOSYS-9", "MELOSYS-3", "MELOSYS-2"]);
  });

  test.each<[string, unknown, string]>([
    ["ingenting", {}, "minst ett filter"],
    ["bare fyllord", { tekst: "hva er det" }, "ingen søkbare ord"],
    ["ukjent status", { status: "Tull" }, "Statusene er: Avklare behov, Ferdig."],
    ["ugyldig dato", { endret_etter: "1. januar" }, "YYYY-MM-DD"],
    ["for mange", { tekst: "x1", maks: 26 }, "1 til 25"],
    ["feil type", { tekst: 5 }, "«tekst» må være tekst"],
    ["ukjent argument", { query: "x" }, "jira_sok tar tekst, status, epic, endret_etter, maks"],
    ["en liste", [], "må være et objekt"],
  ])("sier hva som er galt: %s", (_, args, grunn) => {
    expect(kall("jira_sok", args)).toMatchObject({ feil: true, tekst: expect.stringContaining(grunn) });
  });

  test("bare de 30 første søkeordene brukes, og svaret sier det", () => {
    const ord = Array.from({ length: 30 }, (_, i) => `ukjentord${i}`).join(" ");
    expect(kall("jira_sok", { tekst: `${ord} trekkspill` }).tekst).toStartWith("Ingen saker funnet. Bare de 30 første");
    expect(nøkler({ tekst: `trekkspill ${ord}` })).toHaveLength(3);
  });
});

describe("jira_les", () => {
  test("gir hele saken, med dato for kopien", () => {
    const { tekst, feil } = kall("jira_les", { sak: " melosys-2 " });
    expect(feil).toBe(false);
    expect(tekst).toContain("https://nav.atlassian.net/browse/MELOSYS-2\n\nKopien av Jira har endringer til og med 2026-01-09.");
    expect(tekst).toEndWith(SAKER[1]!.tekst);
  });

  test("en sak som mangler, er et svar og ikke en feil", () => {
    expect(kall("jira_les", { sak: "MELOSYS-77" })).toMatchObject({ feil: false, tekst: expect.stringContaining("finnes ikke i kopien") });
    for (const args of [{}, { sak: "TEST-1" }, { sak: 2 }]) expect(kall("jira_les", args).feil).toBe(true);
  });
});

test("uten fil sier begge verktøyene at Jira ikke er lastet", () => {
  for (const [navn, args] of [["jira_sok", { tekst: "x1" }], ["jira_les", { sak: "MELOSYS-1" }]] as const) {
    expect(kall(navn, args, null)).toEqual({ tekst: IKKE_LASTET, feil: true, saker: [] });
  }
});

// ── Vasken ───────────────────────────────────────────────────────

const rpc = (method: string, params?: unknown) => ({ jsonrpc: "2.0", id: 1, method, params });
const post = (kropp: unknown, ix: typeof IX | null = IX, logg = logger().logg) =>
  svar(new Request("http://x/mcp", { method: "POST", body: typeof kropp === "string" ? kropp : JSON.stringify(kropp) }), { indeks: ix, forsøkt: true }, logg);
const verktøy = async (name: string, args: unknown, ix: typeof IX | null = IX, logg = logger().logg) =>
  ((await (await post(rpc("tools/call", { name, arguments: args }), ix, logg)).json()) as { result: { content: { type: string; text: string }[]; isError: boolean } }).result;
const sifre = (t: string) => t.replace(/\D/g, "");

describe("et nummer som er sluppet gjennom publiseringen", () => {
  const [a, b] = [FNR.slice(0, 6), FNR.slice(6)];
  test.each([
    ["alene", FNR, MASKE],
    ["i en lenke", `https://eksempel.no/person/${FNR}`, `https://eksempel.no/person/${MASKE}`],
    ["over to linjer", `${a}\n${b}`, MASKE],
    ["for en testperson i Tenor", lagNummer("158385"), MASKE],
    ["med kontrollsifre fra 2032", lagNummer2032("150385"), MASKE],
    ["i to tabellceller", `| ${a} | ${b} |`, SKJULT_LINJE],
    ["bak en hel dato", `født 15.03.1985, pnr ${b}`, SKJULT_LINJE],
    ["i en kodet lenke", `https://eksempel.no/?q=%22${FNR}%22`, SKJULT_LINJE],
  ])("%s blir borte fra begge verktøyene, uten å stå i loggen", async (_, skrevet, erstattet) => {
    const { linjer, logg } = logger();
    const ix = lesIndeks(JSON.stringify(filMed([sak(1, { tittel: `Oppdiktet ${skrevet.replaceAll("\n", " ")}`, tekst: `Gjelder trekkspill\n${skrevet}` })])), logg);
    const lest = (await verktøy("jira_les", { sak: "MELOSYS-1" }, ix)).content[0]!.text;
    expect(lest).toEndWith(`Gjelder trekkspill\n${erstattet}`);
    const søkt = (await verktøy("jira_sok", { tekst: "trekkspill" }, ix)).content[0]!.text;
    for (const t of [lest, søkt, JSON.stringify(linjer)]) for (const del of [a, b]) expect(t).not.toContain(del);
    expect(linjer).toEqual([{ nivå: "warn", melding: "Fjernet identnummer fra saker i Jira-filen", felt: { saker: ["MELOSYS-1"] } }]);
  });

  test.each<[string, Partial<Sak>]>([
    ["tittelen", { tittel: `Feil ${FNR}` }],
    ["tittelen på epicen", { epicTittel: `Feil ${FNR}` }],
    ["en etikett", { etiketter: ["web", FNR] }],
    ["statusen", { status: `Feil ${FNR}` }],
    ["typen", { type: `Feil ${FNR}` }],
    ["teksten", { tekst: `Feil ${FNR}` }],
  ])("i %s er borte fra indeksen, så et søk ikke kan bekrefte det", (_, over) => {
    expect(JSON.stringify([...indeks([sak(1, over)]).saker])).not.toContain(FNR);
    expect(kall("jira_sok", { tekst: FNR }, indeks([sak(1, over)])).saker).toEqual([]);
  });

  test("i utdraget er borte også der utdraget kuttes", async () => {
    const ix = indeks([sak(1, { tekst: `trekkspill ${"x".repeat(280)} ${FNR} slutt` })]);
    const { text } = (await verktøy("jira_sok", { tekst: "trekkspill" }, ix)).content[0]!;
    expect(text).toContain("«trekkspill xxx");
    expect(text).not.toContain(a.slice(0, 4));
  });

  test("som bare finnes i svaret, fjernes og logges med sak og antall", async () => {
    const { linjer, logg } = logger();
    const ix = { ...IX, saker: [{ ...SAKER[0]!, tekst: `Gjelder ${FNR} og ${FNR}` }], nummer: new Map([["MELOSYS-1", 0]]) };
    const { text } = (await verktøy("jira_les", { sak: "MELOSYS-1" }, ix, logg)).content[0]!;
    expect(text).toEndWith(`Gjelder ${MASKE} og ${MASKE}`);
    expect(linjer).toEqual([{ nivå: "warn", melding: "Fjernet identnummer fra et svar", felt: { verktoy: "jira_les", saker: ["MELOSYS-1"], antall: 2 } }]);
  });

  test("delt over flere linjer på en måte bare skanneren ser, skjuler hele svaret", () => {
    expect(vask(`<td>${a}</td>\n<td>${b}</td>`)).toEqual({ tekst: SKJULT_SVAR, antall: 1 });
  });

  test("vanlig tekst, NAV-ident og e-post endres ikke", () => {
    const t = "Z999999 skrev til ola@eksempel.no 2026-01-02 om 123 456 kroner";
    expect(vask(t)).toEqual({ tekst: t, antall: 0 });
  });
});

// ── MCP ──────────────────────────────────────────────────────────

describe("MCP over HTTP", () => {
  test("initialize svarer med versjonen klienten ba om, ellers den nyeste", async () => {
    const versjon = async (v: unknown) => ((await (await post(rpc("initialize", { protocolVersion: v }))).json()) as any).result.protocolVersion;
    expect(await versjon("2025-06-18")).toBe("2025-06-18");
    // Denne versjonen krever at flere meldinger kan sendes i én liste.
    expect(await versjon("2025-03-26")).toBe("2025-11-25");
    expect(await versjon("1999-01-01")).toBe("2025-11-25");
  });

  test("tools/list gir de to verktøyene", async () => {
    const { result } = (await (await post(rpc("tools/list"))).json()) as any;
    expect(result.tools.map((t: any) => [t.name, t.inputSchema.type])).toEqual([["jira_sok", "object"], ["jira_les", "object"]]);
  });

  test("varsler og svar fra klienten får 202 uten innhold", async () => {
    for (const kropp of [{ jsonrpc: "2.0", method: "notifications/initialized" }, { jsonrpc: "2.0", id: 1, result: {} }]) {
      const r = await post(kropp);
      expect([r.status, await r.text()]).toEqual([202, ""]);
    }
  });

  test.each<[string, unknown, number, number]>([
    ["ugyldig JSON", "{", 400, -32700],
    ["en liste", [rpc("ping")], 400, -32600],
    ["en liste med bare et varsel", [{ jsonrpc: "2.0", method: "notifications/initialized" }], 400, -32600],
    ["null", null, 400, -32600],
    ["uten method", {}, 400, -32600],
    ["ukjent metode", rpc("resources/list"), 200, -32601],
    ["ukjent verktøy", rpc("tools/call", { name: "slett" }), 200, -32602],
  ])("%s gir en JSON-RPC-feil", async (_, kropp, status, kode) => {
    const r = await post(kropp);
    expect([r.status, ((await r.json()) as any).error.code]).toEqual([status, kode]);
  });

  test("en versjon serveren ikke kan, gir 400", async () => {
    const status = async (versjon?: string) => (await svar(new Request("http://x/mcp", { method: "POST", headers: versjon === undefined ? {} : { "MCP-Protocol-Version": versjon }, body: JSON.stringify(rpc("ping")) }), { indeks: IX, forsøkt: true }, () => {})).status;
    expect(await Promise.all([undefined, "2025-11-25", "2025-06-18", "2025-03-26", "1.0"].map(status))).toEqual([200, 200, 200, 400, 400]);
  });

  // `undefined` er et felt som mangler. 1e999 er gyldig JSON og leses som uendelig.
  test("bare gyldige meldinger kjøres", async () => {
    const status = async (id: string | undefined, method: string | undefined) => {
      const felt = [`"jsonrpc":"2.0"`, ...(id === undefined ? [] : [`"id":${id}`]), ...(method === undefined ? [] : [`"method":${method}`])];
      const r = await svar(new Request("http://x/mcp", { method: "POST", body: `{${felt.join()}}` }), { indeks: IX, forsøkt: true }, () => {});
      return [r.status, r.status === 400 ? ((await r.json()) as any).error.code : r.status === 200 ? Object.keys((await r.json()) as object).join() : await r.text()];
    };
    const ugyldig = [400, -32600];
    for (const id of [`"a"`, `""`, "0", "7", "-1.5"]) {
      expect([id, await status(id, `"ping"`), await status(id, undefined), await status(id, "3"), await status(id, "null")]).toEqual([id, [200, "jsonrpc,id,result"], [202, ""], ugyldig, ugyldig]);
    }
    expect([await status(undefined, `"ping"`), await status(undefined, undefined), await status(undefined, "3")]).toEqual([[202, ""], ugyldig, ugyldig]);
    for (const id of ["null", "1e999", "-1e999", "true", "false", "[]", "{}"]) {
      expect([id, await status(id, `"ping"`), await status(id, undefined), await status(id, "3")]).toEqual([id, ugyldig, ugyldig, ugyldig]);
    }
  });

  test("svaret sier om kallet var feil", async () => {
    expect((await verktøy("jira_sok", {})).isError).toBe(true);
    expect((await verktøy("jira_sok", { tekst: "trekkspill" })).isError).toBe(false);
  });

  test("et nummer på stedet der svaret kuttes, er fjernet først", async () => {
    const svarMed = async (tekst: string) => {
      const ix = indeks([sak(1)]);
      // Etter innlesingen, som ellers ville fjernet nummeret.
      ix.saker[0]!.tekst = tekst;
      return (await verktøy("jira_les", { sak: "MELOSYS-1" }, ix)).content[0]!.text;
    };
    const plass = MAKS_SVARTEGN - (await svarMed("")).length;
    // Nummeret flyttes ett tegn om gangen over stedet der svaret kuttes.
    for (let foran = plass - 14; foran <= plass; foran++) {
      const text = await svarMed(`${"a ".repeat(foran).slice(-foran)}${FNR} slutt ${"b ".repeat(50)}`);
      expect(text).toEndWith("[Svaret er kuttet.]");
      expect(text).not.toContain(FNR.slice(0, 6));
    }
  });

  test("et langt svar kuttes og sier det", async () => {
    const ix = indeks([sak(1, { tekst: "ord ".repeat(10_000) })]);
    const { text } = (await verktøy("jira_les", { sak: "MELOSYS-1" }, ix)).content[0]!;
    expect(text).toEndWith("\n\n[Svaret er kuttet.]");
    expect(text.length).toBeLessThan(MAKS_SVARTEGN + 100);
  });

  test("andre adresser og metoder", async () => {
    const hent = async (sti: string, forsøkt = true) => (await svar(new Request(`http://x${sti}`), { indeks: null, forsøkt }, () => {})).status;
    expect(await Promise.all([hent("/mcp"), hent("/"), hent("/api/live", false), hent("/api/ready", false), hent("/api/ready")])).toEqual([405, 404, 200, 503, 200]);
  });
});

test("et kall som er i gang når stoppsignalet kommer, får svar før serveren stopper", async () => {
  const mappe = mkdtempSync(path.join(tmpdir(), "jira-sok-"));
  const fil = path.join(mappe, "jira.json");
  writeFileSync(fil, JSON.stringify(filMed(SAKER)));
  const server = Bun.spawn([process.execPath, path.join(import.meta.dir, "jira-sok.ts")], { env: { JIRA_SOK_FIL: fil, PORT: "0" }, stdout: "pipe" });
  try {
    const { value } = await server.stdout.getReader().read();
    const { port } = JSON.parse(new TextDecoder().decode(value).trim().split("\n").at(-1)!) as { port: number };
    const kropp = JSON.stringify(rpc("ping"));
    const kobling = connect(port, "127.0.0.1");
    let mottatt = "";
    kobling.on("data", (d) => (mottatt += d));
    // Med Expect svarer serveren «100 Continue» når den har lest hodet. Da er kallet i gang.
    kobling.write(`POST /mcp HTTP/1.1\r\nHost: x\r\nExpect: 100-continue\r\nContent-Length: ${kropp.length}\r\n\r\n`);
    while (!mottatt.includes("100 Continue")) await Bun.sleep(5);
    server.kill("SIGTERM");
    await Bun.sleep(200);
    kobling.write(kropp);
    expect(await server.exited).toBe(0);
    expect(mottatt).toContain("HTTP/1.1 200");
  } finally {
    server.kill("SIGKILL");
    rmSync(mappe, { recursive: true, force: true });
  }
});

// ── Bøtta ────────────────────────────────────────────────────────

/** En etterligning av Google: bøtta, filen og metadatatjenesten. */
function google(over: { eier?: string; adresse?: string } = {}) {
  const g = { generasjon: "1" as string | null, innhold: JSON.stringify(filMed(SAKER)), størrelse: null as number | null, status: 200, kall: [] as string[], videresending: [] as unknown[], signaler: [] as unknown[] };
  const { linjer, logg } = logger();
  const kilde = new Kilde({
    bøtte: "melosys-jira-sok", prosjektnummer: "12345", logg, adresse: over.adresse,
    fetch: async (url, init) => {
      g.videresending.push(init.redirect);
      g.signaler.push(init.signal);
      const nøkkel = (init.headers as Record<string, string> | undefined)?.Authorization ?? "";
      g.kall.push(`${url.replace(/^https?:\/\/[^/]+/, (v) => (v.includes("metadata") ? "META" : ""))}${nøkkel ? " med nøkkel" : ""}`);
      if (url.startsWith("http://metadata.google.internal/")) return Response.json({ access_token: "hemmelig" });
      if (g.status !== 200) return new Response("nei", { status: g.status });
      if (url.endsWith("?fields=projectNumber")) return Response.json({ projectNumber: over.eier ?? "12345" });
      if (g.generasjon === null) return new Response("nei", { status: 404 });
      if (url.includes("alt=media")) return new Response(g.innhold);
      return Response.json({ generation: g.generasjon, size: String(g.størrelse ?? g.innhold.length) });
    },
  });
  return { g, kilde, linjer };
}

describe("filen i bøtta", () => {
  test("lastes med nøkkel fra metadatatjenesten, og hentes ikke på nytt når den er lik", async () => {
    const { g, kilde } = google();
    expect(await kilde.sjekk()).toBe(INTERVALL_MS);
    expect(g.kall).toEqual([
      "META/computeMetadata/v1/instance/service-accounts/default/token",
      "/storage/v1/b/melosys-jira-sok?fields=projectNumber med nøkkel",
      `/storage/v1/b/melosys-jira-sok/o/${JIRA_OBJEKT}?fields=generation,size med nøkkel`,
      `/storage/v1/b/melosys-jira-sok/o/${JIRA_OBJEKT}?alt=media&generation=1 med nøkkel`,
    ]);
    expect(g.videresending).toEqual(["error", "error", "error", "error"]);
    const før = kilde.indeks;
    expect(før!.saker).toHaveLength(SAKER.length);
    await kilde.sjekk();
    expect(g.kall).toHaveLength(7);
    expect(kilde.indeks).toBe(før);
  });

  test("en ny fil tar over", async () => {
    const { g, kilde } = google();
    await kilde.sjekk();
    Object.assign(g, { generasjon: "2", innhold: JSON.stringify(filMed([sak(7)])) });
    await kilde.sjekk();
    expect(kilde.indeks!.saker.map((s) => s.sak)).toEqual(["MELOSYS-7"]);
  });

  test("en slettet fil tømmer søket", async () => {
    const { g, kilde } = google();
    await kilde.sjekk();
    g.generasjon = null;
    expect(await kilde.sjekk()).toBe(INTERVALL_MS);
    expect(kilde.indeks).toBeNull();
    g.generasjon = "1";
    await kilde.sjekk();
    expect(kilde.indeks).not.toBeNull();
  });

  test.each<[string, (g: ReturnType<typeof google>["g"]) => void, string]>([
    ["ugyldig fil", (g) => Object.assign(g, { generasjon: "2", innhold: '{"hemmelig' }), "filen er ikke gyldig JSON"],
    ["for stor fil", (g) => Object.assign(g, { generasjon: "2", størrelse: 1e9 }), "filen er for stor"],
    ["feil fra Google", (g) => Object.assign(g, { status: 503 }), "bøtta svarte 503"],
    ["bøtte som mangler", (g) => Object.assign(g, { status: 404 }), "bøtta svarte 404"],
  ])("%s: den forrige brukes videre, og det prøves igjen snart", async (_, ødelegg, grunn) => {
    const { g, kilde, linjer } = google();
    await kilde.sjekk();
    const før = kilde.indeks;
    ødelegg(g);
    expect(await kilde.sjekk()).toBe(ETTER_FEIL_MS);
    expect(kilde.indeks).toBe(før);
    expect(linjer.at(-1)).toEqual({ nivå: "warn", melding: "Fikk ikke hentet Jira-filen", felt: { grunn, bruker_forrige: true } });
  });

  test("kan ikke bøtta leses på en time, tømmes søket, og filen lastes igjen når den kan leses", async () => {
    const { g, kilde, linjer } = google();
    const start = Date.now();
    try {
      setSystemTime(start);
      await kilde.sjekk();
      g.status = 403;
      setSystemTime(start + MAKS_UTEN_LESING_MS);
      await kilde.sjekk();
      expect(kilde.indeks).not.toBeNull();
      setSystemTime(start + MAKS_UTEN_LESING_MS + 1);
      expect(await kilde.sjekk()).toBe(ETTER_FEIL_MS);
      expect(kilde.indeks).toBeNull();
      expect(linjer.at(-1)).toEqual({ nivå: "warn", melding: "Fikk ikke hentet Jira-filen", felt: { grunn: "bøtta svarte 403", bruker_forrige: false } });
      g.status = 200;
      await kilde.sjekk();
      expect(kilde.indeks).not.toBeNull();
      // En lesing som sier at filen er den samme, teller også.
      setSystemTime(start + 2 * MAKS_UTEN_LESING_MS);
      await kilde.sjekk();
      g.status = 403;
      setSystemTime(start + 3 * MAKS_UTEN_LESING_MS);
      await kilde.sjekk();
      expect(kilde.indeks).not.toBeNull();
    } finally {
      setSystemTime();
    }
  });

  test("loggen sier fra hver gang tilstanden endrer seg, og bare da", async () => {
    expect(MAKS_UTEN_LESING_MS).toBe(3_600_000);
    const start = Date.now();
    const utfall = {
      "samme fil": () => ({}), "ny fil": (n: number) => ({ generasjon: String(100 + n) }),
      "ingen fil": () => ({ generasjon: null }), "feil": () => ({ status: 403 }),
    };
    const [LASTET, INGEN, IGJEN, FEIL] = ["Lastet Jira-filen", "Det ligger ingen Jira-fil i bøtta", "Får lest bøtta igjen, og filen er den samme", "Fikk ikke hentet Jira-filen"];
    const tabell: Record<string, { før: (keyof typeof utfall)[]; pause?: number; linjer: Partial<Record<keyof typeof utfall, string[]>> }> = {
      "ingen": { før: [], linjer: { "ny fil": [LASTET], "ingen fil": [INGEN], "feil": [FEIL] } },
      "fil": { før: ["samme fil"], linjer: { "samme fil": [], "ny fil": [LASTET], "ingen fil": [INGEN], "feil": [FEIL] } },
      "fil etter ingen fil": { før: ["ingen fil", "samme fil"], linjer: { "samme fil": [], "ingen fil": [INGEN] } },
      "fil etter feil": { før: ["samme fil", "feil", "samme fil"], linjer: { "samme fil": [], "ingen fil": [INGEN] } },
      "ingen fil": { før: ["ingen fil"], linjer: { "ny fil": [LASTET], "ingen fil": [], "feil": [FEIL] } },
      "feil ved første forsøk": { før: ["feil"], linjer: { "ny fil": [LASTET], "ingen fil": [INGEN], "feil": [FEIL] } },
      "feil etter ingen fil": { før: ["ingen fil", "feil"], linjer: { "ny fil": [LASTET], "ingen fil": [INGEN], "feil": [FEIL] } },
      "feil, og søket står": { før: ["samme fil", "feil"], linjer: { "samme fil": [IGJEN], "ny fil": [LASTET], "ingen fil": [INGEN], "feil": [FEIL] } },
      "feil, og søket er tømt": { før: ["samme fil", "feil"], pause: MAKS_UTEN_LESING_MS + 1, linjer: { "samme fil": [LASTET], "ny fil": [LASTET], "ingen fil": [INGEN], "feil": [FEIL] } },
    };
    try {
      for (const [navn, { før, pause = 0, linjer: ventet }] of Object.entries(tabell)) {
        const fått: typeof ventet = {};
        for (const nå of Object.keys(ventet) as (keyof typeof utfall)[]) {
          setSystemTime(start);
          const { g, kilde, linjer } = google();
          const steg = async (u: keyof typeof utfall, n: number) => {
            Object.assign(g, { generasjon: "1", status: 200 }, utfall[u](n));
            await kilde.sjekk();
          };
          for (const [i, u] of før.entries()) {
            if (i > 0) setSystemTime(start + pause);
            await steg(u, i);
          }
          const antall = linjer.length;
          await steg(nå, 9);
          fått[nå] = linjer.slice(antall).map((l) => l.melding);
        }
        expect([navn, fått]).toEqual([navn, ventet]);
      }
    } finally {
      setSystemTime();
    }
  });

  test("en fil som ikke lot seg lese, leses på nytt neste gang selv om den ikke er byttet", async () => {
    const { g, kilde } = google();
    await kilde.sjekk();
    Object.assign(g, { generasjon: "2", innhold: "{" });
    await kilde.sjekk();
    g.innhold = JSON.stringify(filMed([sak(7)]));
    await kilde.sjekk();
    expect(kilde.indeks!.saker.map((s) => s.sak)).toEqual(["MELOSYS-7"]);
  });

  test("hvert kall til Google har en tidsgrense, så et kall som henger, ikke stopper letingen etter nye filer", async () => {
    const { g, kilde } = google();
    await kilde.sjekk();
    expect(g.signaler).toHaveLength(4);
    expect(g.signaler.every((s) => s instanceof AbortSignal)).toBe(true);
  });

  test("en bøtte i et annet prosjekt leses ikke, og poden blir klar likevel", async () => {
    const { g, kilde, linjer } = google({ eier: "999" });
    expect(kilde.forsøkt).toBe(false);
    await kilde.sjekk();
    expect([kilde.forsøkt, kilde.indeks, g.kall.length]).toEqual([true, null, 2]);
    expect(linjer.at(-1)!.felt!.grunn).toBe("bøtta tilhører et annet prosjekt");
  });

  test("nøkkelen sendes ikke til en annen adresse enn Google", async () => {
    const { g, kilde } = google({ adresse: "http://localhost:1" });
    await kilde.sjekk();
    expect(kilde.indeks).not.toBeNull();
    expect(g.kall.filter((k) => k.includes("nøkkel") || k.startsWith("META"))).toEqual([]);
  });
});
