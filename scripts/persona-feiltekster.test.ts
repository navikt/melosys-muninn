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
