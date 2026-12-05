import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { lagFixtur } from "./wiki-sok-fixtur.ts";
// Som navnerom, så et navn som mangler feiler i testen som bruker det, ikke i hele filen.
import * as kjerne from "./wiki-sok-kjerne.ts";

const tmp = realpathSync(mkdtempSync(path.join(tmpdir(), "wiki-sok-svargrense-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const env = (rot: string) => ({ WIKI_MODEL_ROOTS: rot, WIKI_READONLY_ROOTS: rot });
const byte = (s: string) => Buffer.byteLength(s, "utf8");
const GRENSE = 15_000;

const ROT = path.join(tmp, "felles");
lagFixtur(ROT, 10);

describe("ingen svar blir lengre enn MAKS_SVAR_BYTE", () => {
  test("grensen er 15 000 byte, og et svar på 15 500 byte kuttes til den", () => {
    expect(kjerne.MAKS_SVAR_BYTE).toBe(GRENSE);
    const nøyaktig = kjerne.kallVerktøy(ROT, env(ROT), "t", {}, { t: () => ({ tekst: "a".repeat(GRENSE), feil: false }) });
    expect(nøyaktig.tekst).toBe("a".repeat(GRENSE));
    const over = kjerne.kallVerktøy(ROT, env(ROT), "t", {}, { t: () => ({ tekst: "a".repeat(15_500), feil: false }) });
    expect(byte(over.tekst)).toBeLessThanOrEqual(GRENSE);
    expect(over.tekst).toEndWith(kjerne.KUTTET_SVAR);
  });

  test("et svar på 1 MB kuttes ved grensen uten å dele et tegn, med synlig merke", () => {
    for (const fyll of ["x", "😀", "é"]) {
      const svar = kjerne.kallVerktøy(ROT, env(ROT), "stor", {}, { stor: () => ({ tekst: fyll.repeat(1_000_000), feil: false }) });
      expect(byte(svar.tekst)).toBeLessThanOrEqual(GRENSE);
      expect(byte(svar.tekst)).toBeGreaterThan(GRENSE - 20);
      expect(svar.tekst.isWellFormed()).toBe(true);
      expect(svar.tekst).toEndWith(`${fyll}${kjerne.KUTTET_SVAR}`);
    }
  });

  test("et ukjent verktøy med et navn på 30 000 tegn gjentas med høyst 100 tegn", () => {
    const svar = kjerne.kallVerktøy(ROT, env(ROT), "v".repeat(30_000), {});
    expect(svar.feil).toBe(true);
    expect(svar.tekst).toBe(`Ukjent verktøy: ${"v".repeat(100)}…`);
  });

  test("fagwiki_les med en sti på 30 000 tegn som ikke finnes, gjentar stien med høyst 100 tegn", () => {
    const svar = kjerne.les(ROT, env(ROT), { relPath: `begreper/${"x".repeat(30_000)}.md` });
    expect(svar.feil).toBe(true);
    expect(byte(svar.tekst)).toBeLessThanOrEqual(GRENSE);
    expect(svar.tekst).toStartWith(`Fant ingen side «begreper/${"x".repeat(91)}…» i fagwikien.`);
  });

  test("fagwiki_les med lang sti i æøå og en første linje på 4 000 CJK-tegn kutter linjen så svaret holder seg under grensen", () => {
    const mapper = Array.from({ length: 3 }, () => "æøå".repeat(40));
    const relPath = `${mapper.join("/")}/side.md`;
    expect(byte(relPath)).toBeGreaterThanOrEqual(730);
    mkdirSync(path.join(ROT, ...mapper), { recursive: true });
    writeFileSync(path.join(ROT, relPath), `${"中".repeat(4000)}\nandre linje\n`);
    const svar = kjerne.les(ROT, env(ROT), { relPath });
    expect(byte(svar.tekst)).toBeLessThanOrEqual(GRENSE);
    expect(svar.tekst).toContain("1: 中中中");
    expect(svar.tekst).toContain(" … [linjen er kuttet, 4000 tegn]");
    expect(svar.tekst).toEndWith("Siden fortsetter: les videre med fra=2.");
    expect(kjerne.les(ROT, env(ROT), { relPath, fra: 2 }).tekst).toContain("2: andre linje");
  });
});

describe("tegn er kodepunkter", () => {
  test("en linje med 3 000 emoji vises hel", () => {
    writeFileSync(path.join(ROT, "begreper", "Emoji.md"), `${"😀".repeat(3000)}\n`);
    const svar = kjerne.les(ROT, env(ROT), { relPath: "begreper/Emoji.md" });
    expect(svar.tekst).toEndWith(`\n1: ${"😀".repeat(3000)}`);
  });

  test("kuttemerket teller kodepunkter: 4 500 emoji gir «4500 tegn»", () => {
    writeFileSync(path.join(ROT, "begreper", "Mange emoji.md"), `${"😀".repeat(4500)}\n`);
    const svar = kjerne.les(ROT, env(ROT), { relPath: "begreper/Mange emoji.md" });
    expect(byte(svar.tekst)).toBeLessThanOrEqual(GRENSE);
    expect(svar.tekst).toEndWith(" … [linjen er kuttet, 4500 tegn]");
  });

  test("søketeksten gjentas med 100 emoji", () => {
    const svar = kjerne.søk(ROT, env(ROT), { tekst: "😀".repeat(150) });
    expect(svar.tekst).toContain(`for «${"😀".repeat(100)}…» i fagwikien`);
  });
});
