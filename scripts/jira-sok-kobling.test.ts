// Koblingen mellom melosys-muninn og melosys-jira-sok: oppføringen i
// bots/melosys/.mcp.json, muninns utgående regel, og det personaen sier om
// verktøyene. En feil her gir ingen feil ved deploy, bare en bot uten Jira.
// At hver HTTP-server har type "http" og en utgående regel, sjekkes for alle
// serverne i yggdrasil-kobling.test.ts. Den inngående regelen hos
// melosys-jira-sok sjekkes i deploy-jira-sok-vakt.test.ts.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Sak } from "../build/jira-fil.ts";
import { MASKE } from "../build/identnummer.ts";
import { lagIndeks } from "../build/jira-sok-indeks.ts";
import { IKKE_LASTET, kallVerktøy, SKJULT_LINJE, SKJULT_SVAR, svarPåMelding, VERKTØY } from "../build/jira-sok-kjerne.ts";

const rot = path.join(import.meta.dir, "..");
const les = (...del: string[]) => readFileSync(path.join(rot, ...del), "utf8");
const rå = les("bots", "melosys", "CLAUDE.md");
const flat = (t: string) => t.replace(/\s+/g, " ");
const persona = flat(rå);
const del = (fra: string, til: string) => flat(rå.slice(rå.indexOf(fra), rå.indexOf(til)));
const fagdel = del("## Slik bruker du fagwikien", "## Slik bruker du kodeverktøyene");
const jiradel = del("## Slik bruker du Jira", "## Når verktøyet ikke virker");
const feildel = del("Jira har også sin egen regel.", "## Hvordan du skal oppføre deg når du ikke vet");

test("melosys-boten har jira-sok-serveren, på appen i nais/jira-sok/vars.json", () => {
  const { mcpServers } = JSON.parse(les("bots", "melosys", ".mcp.json"));
  const { app_name } = JSON.parse(les("nais", "jira-sok", "vars.json"));
  expect(mcpServers["jira-sok"]).toEqual({ type: "http", url: `http://${app_name}/mcp` });
});

describe("bots/melosys/CLAUDE.md: Jira", () => {
  const sak: Sak = { sak: "MELOSYS-1", tittel: "Oppdiktet sak", type: "Feil", status: "Ferdig", endret: "2026-01-02", epic: null, epicTittel: null, etiketter: [], tekst: "Trekkspill" };
  const indeks = lagIndeks({ versjon: 1, sisteEndring: sak.endret, saker: [sak] });
  const svar = (navn: string, args: unknown, ix: typeof indeks | null = indeks) => kallVerktøy(ix, navn, args)!.tekst;

  test("begge delene er funnet", () => {
    expect(jiradel.length).toBeGreaterThan(500);
    expect(feildel.length).toBeGreaterThan(200);
  });

  test("nevner nøyaktig verktøyene appen gir", () => {
    const nevnt = [...new Set([...rå.matchAll(/`(jira_\w+)`/g)].map((m) => m[1]!))].sort();
    expect(nevnt).toEqual(VERKTØY.map((v) => v.name).sort());
  });

  // Personaen siterer svarene, så en endret tekst i appen må endres der også.
  test.each([
    ["et ukjent argument", svar("jira_les", { nummer: 1 }), "Ukjent argument", () => jiradel],
    ["en ugyldig nøkkel", svar("jira_les", { sak: "x" }), "Oppgi «sak» som en saksnøkkel", () => jiradel],
    ["en ukjent status", svar("jira_sok", { status: "x" }), "Ingen saker har den statusen", () => jiradel],
    ["en sak utenfor kopien", svar("jira_les", { sak: "MELOSYS-2" }), "finnes ikke i kopien", () => jiradel],
    ["et søk uten treff", svar("jira_sok", { tekst: "fagott" }), "Ingen saker funnet", () => jiradel],
    ["Jira er ikke lastet", svar("jira_sok", { tekst: "fagott" }, null), "Jira-sakene er ikke lastet", () => feildel],
  ])("siterer svaret for %s", (_, fraAppen, sitat, hvor) => {
    expect(fraAppen).toContain(sitat);
    expect(hvor()).toContain(sitat);
  });

  test("Jira nede er en egen feil: ett svar uten Jira, og ingen påstand om saken", () => {
    expect(IKKE_LASTET).toContain("Si at du ikke fikk slått opp i Jira");
    expect(feildel).toContain('verktøyserveren `"jira-sok"` ikke lastet');
    expect(feildel).toContain("si at **du ikke fikk slått opp i Jira akkurat nå**");
    expect(feildel).toContain("Prøv ikke Jira flere ganger i det svaret.");
    // Uten grensen lette boten i opptil 100 sekunder etter noe som bare står i Jira.
    expect(feildel).toContain("søk høyst to ganger i fagwikien, også om reglene over ber om flere ordformer, og ikke i koden");
    expect(fagdel).toContain("Er Jira nede, søker du høyst to ganger i fagwikien; se «Når verktøyet ikke virker».");
  });

  // Et kall til Jira gjør at muninn ikke sjekker svaret mot fagwikien.
  test("spørsmål om hvordan noe virker, går til fagwikien og ikke til Jira", () => {
    expect(jiradel).toContain("Spør noen hvordan noe virker eller hva regelen er, bruker du fagwikien og ikke Jira.");
    expect(jiradel).toContain("Har fagwikien en side om temaet, svarer du fra den, også når den bare dekker en del av spørsmålet. Si da hva den ikke dekker, og søk ikke i Jira for å fylle ut.");
    expect(jiradel).toContain("Åpne heller ikke sakene som sidene nevner.");
    expect(jiradel).toContain("Spør personen også hvorfor, bruker du Jira til den delen.");
    expect(jiradel).toContain("Bare når fagwikien ikke har noen side om temaet, søker du i Jira etterpå.");
  });

  test("spørsmål om en sak, om hvorfor, om planer og om kjente feil går til Jira", () => {
    expect(jiradel).toContain(
      "Bruk Jira når spørsmålet gjelder en bestemt sak (et MELOSYS-nummer), hvorfor noe ble laget eller endret, hva som ble bestemt, hva som er planlagt, om en feil er kjent, eller når personen ber om saker.",
    );
    expect(fagdel).toContain("Spør noen om en Jira-sak eller om historien bak noe, gå rett til «Slik bruker du Jira».");
    expect(fagdel).toContain("- **Spørsmålet gjelder en Jira-sak eller historien bak noe**: da gjelder «Slik bruker du Jira»");
  });

  test("boten sender ingen til Jira før den har søkt der selv", () => {
    expect(fagdel).toContain("Finner du ingen side om temaet etter søk med flere ordformer, søk i Jira. Finner du det der, si også at svaret er fra Jira og at fagwikien ikke dekker det.");
    expect(fagdel).toContain("Finner du det ikke der heller, si at **fagwikien ikke dekker dette**");
  });

  test("står det ikke i Jira, søker boten i fagwikien før den svarer", () => {
    expect(jiradel).toContain("Søk også i fagwikien, som er delvis skrevet fra Jira.");
  });

  test("lenker til sakene, og et MELOSYS-nummer kan komme fra Jira", () => {
    expect(jiradel).toContain("**Avslutt med lenkene** til sakene du brukte, under «Kilder»");
    expect(jiradel).toContain("Adressen er den verktøyet ga for saken, tegn for tegn.");
    expect(persona).toMatch(/Et saksnummer \(også et MELOSYS-nummer\)[^.]*eller i et svar fra Jira- eller kodeverktøyene i dette svaret/);
  });

  test("et forslag er ikke en beslutning, og «Ferdig» er ikke alltid i produksjon", () => {
    expect(jiradel).toContain("**Skill mellom forslag, beslutning og ferdig arbeid.**");
    expect(jiradel).toContain("«Ferdig» betyr ikke alltid at det er i produksjon.");
  });

  test("et utdrag er ikke nok: saken leses før boten svarer på innholdet", () => {
    expect(jiradel).toContain("**Les saken med `jira_les` før du svarer på noe om innholdet.**");
  });

  test("sier status, når saken ble endret og datoen for kopien, og gjetter ikke hvem en kode er", () => {
    expect(jiradel).toContain("Si hvilken status saken har, og når den sist ble endret.");
    expect(jiradel).toContain("Ikke gjett hvem det er.");
    expect(jiradel).toContain("**Si hvor fersk kopien er**, med datoen fra verktøyets svar.");
    expect(svar("jira_les", { sak: "MELOSYS-1" })).toContain(`Kopien av Jira har endringer til og med ${sak.endret}.`);
  });

  // Lenketeksten er ellers tittelen på saken, og appen skjuler bare numre, ikke navn.
  test("opplysninger om en person gjengis ikke, heller ikke fra tittelen", () => {
    expect(jiradel).toContain("Gjengi aldri opplysninger om en enkeltperson fra en sak, verken fra teksten eller tittelen");
    expect(jiradel).toContain("Det gjelder blant annet navn, alder, helse, sykmelding, familie, arbeidsgiver, inntekt, statsborgerskap og adresse, også når navnet er utelatt. Svar på det saken sier om Melosys: hva systemet gjorde, og hva som ble endret.");
    expect(jiradel).toContain("Står det noe om en enkeltperson i tittelen, er lenketeksten bare saksnummeret.");
  });

  test("siterer det appen skriver når noe er skjult eller kuttet", () => {
    const lang = lagIndeks({ versjon: 1, sisteEndring: sak.endret, saker: [{ ...sak, tekst: "trekkspill ".repeat(4000) }] });
    const kall = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "jira_les", arguments: { sak: sak.sak } } };
    const kuttet = (svarPåMelding(kall, lang, () => {}) as unknown as { result: { content: { text: string }[] } }).result.content[0]!.text.split("\n").at(-1)!;
    expect(kuttet).toMatch(/kuttet/);
    expect(jiradel).toContain(`Det som er skjult («${MASKE}» eller «${SKJULT_LINJE}»), skal være skjult.`);
    expect(jiradel).toContain("Er en hel linje skjult, si at du ikke får lest hele saken, for en beslutning kan stå der.");
    expect(jiradel).toContain(`Står det «${SKJULT_SVAR}», finnes saken, men du kan ikke lese den: si det, og be personen lese den i Jira.`);
    expect(jiradel).toContain(`Slutter svaret med «${kuttet}», mangler du slutten av saken, der de nyeste kommentarene står. Si det, for noe annet kan være bestemt der.`);
  });

  test("boten vet at den har Jira", () => {
    expect(persona).toContain("Du har **tre verktøysett**");
    expect(persona).toContain(
      "**Du kan søke og lese i fagwikien og Jira-kopien, og slå opp i koden til melosys-eessi, melosys-web og melosys-api**, og ingenting annet. Ingen Confluence, ingen nettsøk, og ingen annen kode: de andre repoene har du ikke.",
    );
  });
});

test("velkomstteksten nevner Jira, og sier at de svarene ikke blir sjekket", () => {
  const velkomst = flat(les("bots", "melosys", "welcome.md"));
  expect(velkomst).toContain("- teamets Jira-saker (kopi)");
  expect(velkomst).toContain("svar fra koden og Jira blir ikke sjekket");
});
