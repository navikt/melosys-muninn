// Melosys-personaen sorterer verktøyets feilsvar etter hvordan de begynner:
// feil i bottens eget kall, eller at søket er nede. En feiltekst personaen
// ikke nevner, havner i «søket virker ikke», også når boten bare skulle rettet
// kallet sitt.
import { expect, test } from "bun:test";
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

test("kodeverktøyene får også beskjed om å rette et feilstavet verktøynavn", () => {
  const treff = punkter.filter((p) => p.includes("`Unknown tool`") && p.includes("Kall igjen") && !p.includes("fagwiki_"));
  expect(treff.length).toBeGreaterThan(0);
});

test("punktet om at kodeoppslaget ikke virker, gjelder kodeverktøyene og nevner error-felt og tidsavbrudd", () => {
  // Regelen om å rette kallet sier det også, for et kall som feiler likt to ganger.
  const treff = punkter.filter((p) => p.includes("kodeoppslaget ikke virker"));
  for (const p of treff) expect(p, p).not.toMatch(/^\*\*`fagwiki_/);
  const annen = treff.filter((p) => /^\*\*Et kodeverktøy svarer/.test(p));
  expect(annen.length).toBe(1);
  expect(annen[0]).toContain("`error`-felt");
  expect(annen[0]).toContain("tidsavbrudd");
});

// yggdrasils svar ved feil i kallet (src/mcp/server.ts) er vanlig tekst, ikke
// et `error`-felt; boten skal rette kallet, ikke gi opp.
test.each(["Repository not found", "File not found", "No symbol found matching"])(
  "personaen sier hva boten gjør når et kodeverktøy svarer «%s»",
  (tekst) => {
    expect(persona).toContain(`«${tekst}»`);
  },
);
