// Melosys-personaen sorterer verktøyets feilsvar etter hvordan de begynner:
// feil i bottens eget kall, eller at søket er nede. En feiltekst personaen
// ikke nevner, havner i «søket virker ikke», også når boten bare skulle rettet
// kallet sitt.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import * as kjerne from "../build/wiki-sok-kjerne.ts";

const rot = path.join(import.meta.dir, "..");
const kilde = readFileSync(path.join(rot, "build", "wiki-sok-kjerne.ts"), "utf8");
// Linjeskift i personaen deler en feiltekst over to linjer.
const persona = readFileSync(path.join(rot, "bots", "melosys", "CLAUDE.md"), "utf8").replace(/\s+/g, " ");

const feilsvar = [...kilde.matchAll(/tekst:\s*(`[^`]*`|"[^"]*"|[A-Z_]+)\s*,\s*feil:\s*true/g)].map((m) => {
  const uttrykk = m[1]!;
  if (/^[A-Z_]+$/.test(uttrykk)) return (kjerne as Record<string, unknown>)[uttrykk] as string;
  return uttrykk.slice(1, -1);
});

/** Begynnelsen av feilteksten fram til første «:» eller «.», uten innsatte verdier. */
function kjennetegn(tekst: string): string {
  return tekst
    .replace(/\$\{[^}]*\}/g, "\0")
    .split(/[:.]/)[0]!
    .split("\0")
    .map((del) => del.replace(/[«»]/g, "").trim())
    .find((del) => /\p{L}/u.test(del))!;
}

test("alle feilsvar i wiki-sok-kjerne.ts er funnet", () => {
  expect(feilsvar.length).toBe(kilde.match(/feil: true/g)!.length);
});

test.each(feilsvar.map((t) => [kjennetegn(t)]))("personaen nevner feilsvaret «%s»", (kjenne) => {
  expect(persona.includes(kjenne), `bots/melosys/CLAUDE.md nevner ikke «${kjenne}»`).toBe(true);
});

// Hvert punkt om feil skal si hvilke verktøy det gjelder. muninn gir en feil
// fra et kodeverktøy som `{error: …}`, og et punkt uten verktøynavn som nevner
// `error`-felt, får boten til å si at fagwikien er nede når yggdrasil er det.
const punkter = readFileSync(path.join(rot, "bots", "melosys", "CLAUDE.md"), "utf8")
  .split(/\n\s*- /)
  .map((p) => p.replace(/\s+/g, " "));

test.each(["Fagwikien er ikke tilgjengelig", "Wikien lastes ennå"])(
  "punktet om «%s» sier at det gjelder fagwiki-verktøyene",
  (tekst) => {
    const treff = punkter.filter((p) => p.includes(tekst));
    expect(treff.length).toBeGreaterThan(0);
    for (const p of treff) expect(p, p).toMatch(/^\*\*`fagwiki_sok` eller `fagwiki_les`/);
  },
);

// Kodeverktøyenes feil har én generell regel med fire hint, ikke én regel per
// tekst: yggdrasil legger til nye feiltekster, og en tekst personaen ikke
// nevner skal likevel gi ett rettet kall og så «kodeoppslaget virker ikke».
describe("kodeverktøyenes feilregler", () => {
  const rå = readFileSync(path.join(rot, "bots", "melosys", "CLAUDE.md"), "utf8");
  const kodedel = rå
    .slice(rå.indexOf("Kodeverktøyene (`search`"), rå.indexOf("Svar aldri på et kodespørsmål"))
    .replace(/\s+/g, " ");
  const kodepunkter = kodedel.split(/ - (?=\*\*)/);
  const generell = kodepunkter.find((p) => p.startsWith("**Et kodeverktøy svarer med noe annet enn et resultat**"))!;
  const tomt = kodepunkter.find((p) => p.startsWith("**Et tomt treff er ikke en feil**"))!;
  // Setninger, og et punkt i en liste er alltid en ny setning.
  const setninger = (t: string) => t.split(/(?<=[.:])\s+(?=[A-ZÆØÅ«*`])|\s-\s/);

  test("kodedelen er funnet", () => {
    expect(kodedel.length).toBeGreaterThan(200);
    expect(generell).toBeDefined();
    expect(tomt).toBeDefined();
  });

  test("den generelle regelen gjelder ethvert svar som ikke er et resultat", () => {
    expect(generell).toContain("`error`-felt");
    expect(generell).toContain("tidsavbrudd");
    expect(generell).toMatch(/en tekst i stedet for treff, hva teksten enn sier/);
  });

  test("den generelle regelen retter kallet én gang og sier så at kodeoppslaget ikke virker", () => {
    expect(generell).toMatch(/rett kallet ditt én gang/);
    expect(generell).toMatch(/verktøynavnet nøyaktig slik det står i verktøylisten/);
    expect(generell).toMatch(/Gir det rettede kallet samme slags svar, eller ville det blitt likt det første, si «Kodeoppslaget virker ikke for dette spørsmålet akkurat nå»/);
    expect(generell).toMatch(/Si aldri at symbolet, filen eller repoet ikke finnes ut fra en feilmelding alene/);
  });

  test("hint: repoets nøyaktige navn", () => {
    expect(generell).toMatch(/Repoet heter nøyaktig `melosys-eessi`, `melosys-web` eller `melosys-api`\./);
  });

  // yggdrasil indekserer melosys-webs .js/.jsx.
  test("ingen hint sier at melosys-webs JavaScript ikke er indeksert", () => {
    expect(generell).not.toMatch(/`\.jsx?`/);
    expect(generell).not.toMatch(/ikke indeksert/);
  });

  // symbol_context og impact svarer på et kort navn med
  // `{ candidates, total, note }` når flere symboler passer, og på et fullt navn
  // som finnes i flere repoer. Det er et vanlig svar, ikke en feil: leser boten
  // det som «en tekst i stedet for treff», sier den at kodeoppslaget ikke virker.
  describe("kandidatlisten fra symbol_context og impact", () => {
    const steg = rå.slice(rå.indexOf("## Slik bruker du kodeverktøyene"), rå.indexOf("## Når verktøyet ikke virker")).replace(/\s+/g, " ");

    test("den generelle regelen sier at kandidatlisten ikke er et feilsvar", () => {
      expect(generell).toMatch(/En liste `candidates` fra `symbol_context` eller `impact` er heller ikke et feilsvar; se punkt 2 under «Slik bruker du kodeverktøyene»\./);
      for (const s of setninger(generell).filter((s) => s.includes("candidates"))) expect(s, s).toMatch(/ikke et feilsvar/);
    });

    test("boten velger én kandidat etter fil eller repo og kaller samme verktøy igjen med dens qualified_name og repo", () => {
      expect(steg).toMatch(/Svarer `symbol_context` eller `impact` med en liste `candidates` i stedet for symbolet, er navnet ikke fullt eller ikke riktig, eller så finnes det i flere repoer:/);
      expect(steg).toMatch(/velg den som passer spørsmålet ut fra `file` \(repo og sti\), og kall samme verktøy igjen med dens `qualified_name` og med `repo`\./);
    });

    // Etter et kort navn ble steg 1 hoppet over. Å sende samme korte navn
    // tilbake (med `repo` satt) bryter steg 1; boten går tilbake dit.
    test("passer ingen kandidat, går boten tilbake til steg 1: search og qualified_name fra et treff", () => {
      expect(steg).toMatch(/Passer ingen, gå tilbake til steg 1: søk med `search`, og kall samme verktøy med `qualified_name` fra et treff\./);
      expect(steg).not.toMatch(/kall igjen med `repo` satt/);
    });

    test("passer flere kandidater like godt, spør boten personen", () => {
      expect(steg).toMatch(/Passer flere like godt, spør personen hvilken som menes\./);
    });

    // yggdrasils egne tekster endrer seg; personaen beskriver formen, ikke teksten.
    test("personaen siterer ikke yggdrasils note-tekster", () => {
      expect(persona).not.toMatch(/several symbols match|matches by name only|is in several repos|found by the last part/);
    });
  });

  test("hint: search_pattern retter både pattern og path_glob", () => {
    expect(generell).toMatch(/`search_pattern`: forenkle `pattern`, og fjern eller rett `path_glob`\./);
  });

  test("hint: read_source ber om linjer i filen", () => {
    expect(generell).toMatch(/`read_source`: be om linjer som ligger i filen, eller ingen linjer\./);
  });

  test("et tomt treff sjekker repoets navn og prøver igjen før «ikke funnet»", () => {
    for (const t of ["No symbol found matching", "No matches found for pattern", "No files found in repo"]) expect(tomt).toContain(`«${t}`);
    const sjekk = tomt.indexOf("sjekk først repoets navn");
    const igjen = tomt.indexOf("prøv så én gang til");
    const ikkeFunnet = tomt.indexOf("Først da sier du at du ikke fant det");
    expect(sjekk).toBeGreaterThan(-1);
    expect(igjen).toBeGreaterThan(sjekk);
    expect(ikkeFunnet).toBeGreaterThan(igjen);
  });

  // I prod kalte boten symbol_context med navnet slik spørsmålet skrev det,
  // fikk «No symbol found matching …» og svarte at symbolet ikke fantes.
  test("symbol_context og impact kalles bare med qualified_name fra et søk eller en kandidat", () => {
    const steg = rå.slice(rå.indexOf("## Slik bruker du kodeverktøyene"), rå.indexOf("## Når verktøyet ikke virker")).replace(/\s+/g, " ");
    expect(steg).toMatch(
      /Kall aldri `symbol_context` eller `impact` med et navn slik personen skrev det: bruk alltid `qualified_name` fra et treff fra `search` i dette svaret, eller fra en kandidat \(steg 2\)\./,
    );
    expect(steg).toMatch(/\*\*Hvem kaller den, hvor brukes den:\*\* `symbol_context` med `qualified_name` fra treffet\./);
  });

  test("den generelle regelen gjelder ikke et tomt treff", () => {
    expect(generell).toMatch(/Et tomt treff er ikke et feilsvar; se punktet under\./);
  });

  test("et tomt svar fra search er også et tomt treff", () => {
    expect(tomt).toMatch(/eller `\[\]` fra `search`\)/);
  });

  test("«No symbol found» fra symbol_context eller impact gir search og et nytt kall med qualified_name", () => {
    expect(tomt).toMatch(/Svarer `symbol_context` eller `impact` «No symbol found matching …», trenger verktøyet det fulle navnet:/);
    const søk = tomt.indexOf("kall `search` med navnet");
    const kortere = tomt.indexOf("med bare metode- eller klassenavnet");
    const nyttKall = tomt.indexOf("kall så samme verktøy igjen med `qualified_name` fra treffet der klassen stemmer");
    expect(søk).toBeGreaterThan(-1);
    expect(kortere).toBeGreaterThan(søk);
    expect(nyttKall).toBeGreaterThan(kortere);
    expect(tomt).toMatch(/Si aldri at symbolet ikke finnes før du har gjort dette\./);
  });

  test("ingen regel for kodeverktøyene sier at fagwikien er nede", () => {
    expect(kodedel).toMatch(/feil fra dem sier ingenting om fagwikien/i);
    for (const s of setninger(kodedel)) expect(s, s).not.toMatch(/\bsi at[^,]*(fagwiki|wikien)/i);
  });

  // En setning som ber boten si at noe ikke finnes eller mangler, må forby
  // det eller kreve et søk først; ellers kan en feilmelding bli «filen finnes ikke».
  test("ingen setning i personaen ber boten si at noe ikke finnes", () => {
    const risikable = setninger(rå.replace(/\s+/g, " ")).filter((s) =>
      /\b(si|sier|svar|svarer|melde|meld)\b[^.]*(ikke finnes|finnes ikke|ikke eksisterer|mangler)/i.test(s),
    );
    expect(risikable.length).toBeGreaterThan(0);
    for (const s of risikable) expect(s, s).toMatch(/\b(aldri|Ikke si|ikke at)\b/);
  });

  test("grensen på ett nytt forsøk gjelder innenfor ett svar", () => {
    // Et forbud mot å kalle igjen uten at det gjelder dette svaret, stopper også «prøv igjen».
    for (const s of setninger(kodedel).filter((s) => /(aldri|ikke)[^.]*(på nytt|igjen)/.test(s) || /(på nytt|igjen)[^.]*aldri/.test(s)))
      expect(s, s).toMatch(/svar/);
    expect(kodedel).toMatch(/Grensen på ett nytt forsøk gjelder innenfor ett svar: ber personen deg prøve igjen i en ny melding, kaller du verktøyet på nytt\./);
  });
});
