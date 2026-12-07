// /chat gjør `[tekst](<url>)` om til ren tekst, ikke en lenke: muninns
// formatWebHtml godtar ikke vinkelparenteser rundt adressen. En persona som
// viser lenkeformen med `](<`, får modellen til å skrive den slik.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const rot = path.join(import.meta.dir, "..");
const filer = [
  ...readdirSync(path.join(rot, "bots"), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => path.join("bots", d.name, "CLAUDE.md")),
  path.join("docs", "bot-folder-notes.md"),
];

test("det finnes minst én bot-persona å sjekke", () => {
  expect(filer.length).toBeGreaterThan(1);
});

test.each(filer)("%s viser ingen lenkeform med vinkelparenteser rundt adressen", (fil) => {
  let tekst: string;
  try {
    tekst = readFileSync(path.join(rot, fil), "utf8");
  } catch {
    return; // en bot-mappe uten persona
  }
  const treff = tekst.split("\n").filter((l) => l.includes("](<"));
  expect(treff, `${fil} har «](<», som /chat viser som ren tekst`).toEqual([]);
});
